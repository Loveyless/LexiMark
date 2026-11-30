import { afterEach, describe, expect, it, vi } from 'vitest'

type VoiceListener = () => void

function installSpeechMock(initialVoices: SpeechSynthesisVoice[] = []) {
  const listeners = new Set<VoiceListener>()
  const spoken: SpeechSynthesisUtterance[] = []
  let voices = initialVoices

  class MockUtterance {
    text: string
    lang = ''
    rate = 1
    voice: SpeechSynthesisVoice | null = null

    constructor(text: string) {
      this.text = text
    }
  }

  vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance)
  vi.stubGlobal('window', {
    speechSynthesis: {
      getVoices: vi.fn(() => voices),
      addEventListener: vi.fn((type: string, cb: VoiceListener) => {
        if (type === 'voiceschanged') listeners.add(cb)
      }),
      removeEventListener: vi.fn((type: string, cb: VoiceListener) => {
        if (type === 'voiceschanged') listeners.delete(cb)
      }),
      cancel: vi.fn(),
      speak: vi.fn((utterance: SpeechSynthesisUtterance) => {
        spoken.push(utterance)
      }),
    },
    setTimeout,
    clearTimeout,
  })

  return {
    spoken,
    setVoices(next: SpeechSynthesisVoice[]) {
      voices = next
    },
    fireVoicesChanged() {
      for (const listener of listeners) listener()
    },
    finishLast(type: 'end' | 'error' = 'end') {
      const utterance = spoken.at(-1)
      if (!utterance) return
      if (type === 'end') {
        utterance.onend?.call(utterance, {} as SpeechSynthesisEvent)
      } else {
        utterance.onerror?.call(utterance, {} as SpeechSynthesisErrorEvent)
      }
    },
  }
}

function makeVoice(voiceURI: string, name = voiceURI): SpeechSynthesisVoice {
  return {
    default: false,
    lang: 'en-US',
    localService: true,
    name,
    voiceURI,
  } as SpeechSynthesisVoice
}

describe('speak', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('waits for the selected voice before first playback when voices load asynchronously', async () => {
    const speech = installSpeechMock()
    const selectedVoice = makeVoice('selected-voice')
    const { speak } = await import('./speak')

    speak('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: selectedVoice.voiceURI,
    }, true)

    expect(speech.spoken).toHaveLength(0)

    speech.setVoices([selectedVoice])
    speech.fireVoicesChanged()
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(1)
    expect(speech.spoken[0]?.voice).toBe(selectedVoice)
  })

  it('uses an already available selected voice immediately', async () => {
    const selectedVoice = makeVoice('selected-voice')
    const speech = installSpeechMock([selectedVoice])
    const { speak } = await import('./speak')

    speak('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: selectedVoice.voiceURI,
    }, true)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(1)
    expect(speech.spoken[0]?.voice).toBe(selectedVoice)
  })

  it('preloads voices before the first playback', async () => {
    const speech = installSpeechMock()
    const selectedVoice = makeVoice('selected-voice')
    const { preloadSpeechVoices, speak } = await import('./speak')

    preloadSpeechVoices({ speakVoiceURI: selectedVoice.voiceURI })
    speech.setVoices([selectedVoice])
    speech.fireVoicesChanged()
    await Promise.resolve()

    speak('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: selectedVoice.voiceURI,
    }, true)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(1)
    expect(speech.spoken[0]?.voice).toBe(selectedVoice)
  })

  it('resolves a pending playback when a newer playback cancels it', async () => {
    const speech = installSpeechMock()
    const { speakAndWait } = await import('./speak')

    const first = speakAndWait('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: '',
    }, true)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(1)

    const second = speakAndWait('world', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: '',
    }, true)
    await Promise.resolve()

    await expect(first).resolves.toBe('canceled')
    expect(speech.spoken).toHaveLength(2)

    speech.finishLast()
    await expect(second).resolves.toBe('spoken')
  })

  it('does not throttle a request canceled before speech is queued', async () => {
    const speech = installSpeechMock()
    const selectedVoice = makeVoice('selected-voice')
    const { speakAndWait } = await import('./speak')

    const first = speakAndWait('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: selectedVoice.voiceURI,
    }, false)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(0)

    const interrupting = speakAndWait('world', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: '',
    }, true)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(1)

    speech.setVoices([selectedVoice])
    speech.fireVoicesChanged()
    await Promise.resolve()

    await expect(first).resolves.toBe('canceled')

    speech.finishLast()
    await expect(interrupting).resolves.toBe('spoken')

    const retry = speakAndWait('hello', {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: selectedVoice.voiceURI,
    }, false)
    await Promise.resolve()

    expect(speech.spoken).toHaveLength(2)

    speech.finishLast()
    await expect(retry).resolves.toBe('spoken')
  })

  it('speaks a sentence queue in order with a pause between sentences', async () => {
    vi.useFakeTimers()
    const speech = installSpeechMock()
    const { speakSentencesAndWait } = await import('./speak')
    const playback = speakSentencesAndWait(['First sentence.', 'Second sentence.'], {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: '',
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(speech.spoken.map(({ text }) => text)).toEqual(['First sentence.'])
    speech.finishLast()
    await Promise.resolve()
    await Promise.resolve()
    expect(speech.spoken).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(420)
    expect(speech.spoken.map(({ text }) => text)).toEqual(['First sentence.', 'Second sentence.'])
    speech.finishLast()
    await expect(playback).resolves.toBe('spoken')
  })

  it('cancels a sentence queue immediately, including during the pause', async () => {
    vi.useFakeTimers()
    const speech = installSpeechMock()
    const { speakSentencesAndWait, stopSpeech } = await import('./speak')
    const playback = speakSentencesAndWait(['First sentence.', 'Second sentence.'], {
      speakLang: 'en-US',
      speakRate: 0.9,
      speakVoiceURI: '',
    })
    await Promise.resolve()
    await Promise.resolve()

    speech.finishLast()
    await Promise.resolve()
    await Promise.resolve()
    stopSpeech()

    await expect(playback).resolves.toBe('canceled')
    await vi.advanceTimersByTimeAsync(420)
    expect(speech.spoken).toHaveLength(1)
  })
})
