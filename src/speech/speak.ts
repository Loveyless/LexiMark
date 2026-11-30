import { SPEECH_REPEAT_MS } from '../shared/constants'
import type { Settings } from '../shared/types'

export type SpeakResult = 'spoken' | 'skipped' | 'canceled' | 'error'

const lastSpoken = new Map<string, number>()
const SELECTED_VOICE_WAIT_MS = 1200

let voicesCache: SpeechSynthesisVoice[] = []
let voicesBound = false
let speakRequestId = 0
let activeSpeechFinish: ((result: SpeakResult) => void) | null = null
let activeRequestCancel: (() => void) | null = null
const SENTENCE_PAUSE_MS = 420

function getVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !window.speechSynthesis) return []
  if (!voicesBound) {
    voicesBound = true
    voicesCache = window.speechSynthesis.getVoices()
    // Chrome 首次调用常常返回空，等 voiceschanged
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      voicesCache = window.speechSynthesis.getVoices()
    })
  } else if (voicesCache.length === 0) {
    voicesCache = window.speechSynthesis.getVoices()
  }
  return voicesCache
}

/** 暴露给 UI：当前可用 voice 列表。返回前会触发懒加载。 */
export function listVoices(): SpeechSynthesisVoice[] {
  return getVoices()
}

/** UI 订阅 voice 列表变化（getVoices 异步初始化）。返回取消函数。 */
export function onVoicesChanged(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.speechSynthesis) return () => {}
  const handler = () => cb()
  window.speechSynthesis.addEventListener?.('voiceschanged', handler)
  return () => window.speechSynthesis.removeEventListener?.('voiceschanged', handler)
}

/** 页面启动时预热浏览器 voice 列表，降低首次朗读落到默认 voice 的概率。 */
export function preloadSpeechVoices(
  settings: Pick<Settings, 'speakVoiceURI'>,
): void {
  getVoices()
  if (settings.speakVoiceURI) {
    void waitForSelectedVoice(settings.speakVoiceURI)
  }
}

function pickVoice(uri: string): SpeechSynthesisVoice | undefined {
  if (!uri) return undefined
  const voices = getVoices()
  if (voices.length === 0) return undefined
  return voices.find((v) => v.voiceURI === uri)
}

function waitForSelectedVoice(uri: string): Promise<SpeechSynthesisVoice | undefined> {
  if (!uri || typeof window === 'undefined' || !window.speechSynthesis) {
    return Promise.resolve(undefined)
  }

  const immediate = pickVoice(uri)
  if (immediate) return Promise.resolve(immediate)

  return new Promise((resolve) => {
    let done = false
    let timer: number | undefined

    const cleanup = () => {
      if (timer != null) window.clearTimeout(timer)
      window.speechSynthesis.removeEventListener?.('voiceschanged', check)
    }

    const finish = (voice: SpeechSynthesisVoice | undefined) => {
      if (done) return
      done = true
      cleanup()
      resolve(voice)
    }

    const check = () => {
      const voice = pickVoice(uri)
      if (voice) finish(voice)
    }

    window.speechSynthesis.addEventListener?.('voiceschanged', check)
    timer = window.setTimeout(() => finish(pickVoice(uri)), SELECTED_VOICE_WAIT_MS)
    check()
  })
}

/**
 * Web Speech API 朗读单个英文词（PRD §11）。
 * - 同词 SPEECH_REPEAT_MS 内不重复
 * - 默认 en-US / 美音 / 0.9 语速
 * - force=true 时跳过节流（用户点发音按钮）
 */
export function speak(
  word: string,
  settings: Pick<Settings, 'speakLang' | 'speakRate' | 'speakVoiceURI'>,
  force = false,
): void {
  void speakAndWait(word, settings, force)
}

export function speakAndWait(
  word: string,
  settings: Pick<Settings, 'speakLang' | 'speakRate' | 'speakVoiceURI'>,
  force = false,
): Promise<SpeakResult> {
  return speakAsync([word], settings, force, 0)
}

export function speakSentencesAndWait(
  sentences: readonly string[],
  settings: Pick<Settings, 'speakLang' | 'speakRate' | 'speakVoiceURI'>,
): Promise<SpeakResult> {
  return speakAsync(sentences, settings, true, SENTENCE_PAUSE_MS)
}

export function stopSpeech(): void {
  cancelCurrentSpeech()
}

async function speakAsync(
  parts: readonly string[],
  settings: Pick<Settings, 'speakLang' | 'speakRate' | 'speakVoiceURI'>,
  force: boolean,
  pauseMs: number,
): Promise<SpeakResult> {
  const texts = parts.map((part) => part.trim()).filter(Boolean)
  if (texts.length === 0) return 'skipped'
  if (typeof window === 'undefined' || !window.speechSynthesis) return 'skipped'
  if (!force) {
    const now = Date.now()
    if (texts.length !== 1) return 'skipped'
    const key = texts[0]!.toLowerCase()
    const last = lastSpoken.get(key) ?? 0
    if (now - last < SPEECH_REPEAT_MS) return 'skipped'
  }
  cancelCurrentSpeech()
  const requestId = ++speakRequestId
  return new Promise<SpeakResult>((resolve) => {
    let done = false
    const finishRequest = (result: SpeakResult) => {
      if (done) return
      done = true
      if (activeRequestCancel === cancelRequest) activeRequestCancel = null
      resolve(result)
    }
    const cancelRequest = () => finishRequest('canceled')
    activeRequestCancel = cancelRequest

    void (async () => {
      const voice = await waitForSelectedVoice(settings.speakVoiceURI ?? '')
      if (requestId !== speakRequestId) return finishRequest('canceled')
      if (!force) lastSpoken.set(texts[0]!.toLowerCase(), Date.now())
      for (let index = 0; index < texts.length; index++) {
        if (requestId !== speakRequestId) return finishRequest('canceled')
        const result = await speakUtterance(texts[index]!, settings, voice)
        if (result !== 'spoken') return finishRequest(result)
        if (index < texts.length - 1) {
          await new Promise<void>((resume) => window.setTimeout(resume, pauseMs))
        }
      }
      finishRequest('spoken')
    })().catch(() => finishRequest('error'))
  })
}

function speakUtterance(
  text: string,
  settings: Pick<Settings, 'speakLang' | 'speakRate'>,
  voice: SpeechSynthesisVoice | undefined,
): Promise<SpeakResult> {
  const u = new SpeechSynthesisUtterance(text)
  u.lang = settings.speakLang ?? 'en-US'
  const rate = typeof settings.speakRate === 'number' ? settings.speakRate : 0.9
  u.rate = Math.min(Math.max(rate, 0.5), 1.5)
  if (voice) u.voice = voice

  return new Promise<SpeakResult>((resolve) => {
    let done = false
    const finish = (result: SpeakResult) => {
      if (done) return
      done = true
      u.onend = null
      u.onerror = null
      if (activeSpeechFinish === finish) activeSpeechFinish = null
      resolve(result)
    }
    activeSpeechFinish = finish
    u.onend = () => finish('spoken')
    u.onerror = () => finish('error')
    try {
      window.speechSynthesis.speak(u)
    } catch (e) {
      console.warn('[LexiMark] speak failed:', e)
      finish('error')
    }
  })
}

function cancelCurrentSpeech(): void {
  speakRequestId++
  const cancelRequest = activeRequestCancel
  activeRequestCancel = null
  cancelRequest?.()
  finishActiveSpeech('canceled')
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel()
  }
}

export function clearSpeechCache(): void {
  lastSpoken.clear()
  cancelCurrentSpeech()
}

function finishActiveSpeech(result: SpeakResult): void {
  const finish = activeSpeechFinish
  if (!finish) return
  activeSpeechFinish = null
  finish(result)
}
