import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '../shared/constants'
import type { SpeakResult } from '../speech/speak'

const speakMock = vi.hoisted(() => ({
  speakSentencesAndWait: vi.fn<() => Promise<SpeakResult>>(),
  stopSpeech: vi.fn(),
}))

vi.mock('../speech/speak', () => speakMock)

import {
  buildParagraphSpeechText,
  computeFloatingButtonPosition,
  configureParagraphSpeech,
  disableParagraphSpeech,
  splitSentences,
} from './paragraph-speech'

type Listener = (event: any) => void

function createEventTarget() {
  const listeners = new Map<string, Set<Listener>>()
  return {
    addEventListener(type: string, fn: Listener) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, event: Record<string, unknown> = {}) {
      for (const fn of listeners.get(type) ?? []) fn(event)
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

function createFakeDom(paragraphText = 'First sentence. Second sentence.') {
  const docEvents = createEventTarget()
  const rootEvents = createEventTarget()
  const winEvents = createEventTarget()

  const rootChildren: any[] = []
  let shadowButtons: any[] = []
  const body = { tagName: 'BODY', parentElement: null }

  const makeMockButton = () => {
    const events = createEventTarget()
    const attrs = new Map<string, string>()
    const btn: any = {
      tagName: 'BUTTON',
      type: '',
      className: '',
      innerHTML: '',
      title: '',
      style: {} as Record<string, string>,
      addEventListener: events.addEventListener,
      removeEventListener: events.removeEventListener,
      dispatch: events.dispatch,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      remove: () => {
        shadowButtons = shadowButtons.filter((b) => b !== btn)
      },
    }
    return btn
  }

  const makeHost = () => {
    const shadow = {
      appendChild(child: any) {
        if (child.tagName === 'BUTTON') shadowButtons.push(child)
        return child
      },
    }
    const hostEl: any = {
      tagName: 'DIV',
      id: '',
      attachShadow: vi.fn(() => shadow),
      contains: () => false,
      remove: () => {
        const idx = rootChildren.indexOf(hostEl)
        if (idx >= 0) rootChildren.splice(idx, 1)
      },
    }
    return hostEl
  }

  const paragraph: any = {
    nodeType: 1,
    tagName: 'P',
    isConnected: true,
    isContentEditable: false,
    parentElement: body,
    children: [],
    matches: () => false,
    closest: (sel: string) => (sel.includes('p') && !sel.includes('aside') && !sel.includes('button') ? paragraph : null),
    querySelector: () => null,
    getBoundingClientRect: () => ({
      left: 100,
      right: 500,
      top: 200,
      bottom: 248,
      width: 400,
      height: 48,
    }),
  }

  const textNode = {
    nodeType: 3,
    nodeValue: paragraphText,
    parentElement: paragraph,
  }

  const documentElement = {
    appendChild(child: any) {
      rootChildren.push(child)
      return child
    },
    addEventListener: rootEvents.addEventListener,
    removeEventListener: rootEvents.removeEventListener,
  }

  vi.stubGlobal('NodeFilter', {
    SHOW_TEXT: 4,
    FILTER_ACCEPT: 1,
    FILTER_REJECT: 2,
  })
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout: (cb: () => void, ms?: number) => setTimeout(cb, ms),
    clearTimeout,
    addEventListener: winEvents.addEventListener,
    removeEventListener: winEvents.removeEventListener,
  })
  vi.stubGlobal('document', {
    body,
    documentElement,
    addEventListener: docEvents.addEventListener,
    removeEventListener: docEvents.removeEventListener,
    createElement: (tag: string) => {
      if (tag === 'button') return makeMockButton()
      if (tag === 'div') return makeHost()
      return { tagName: tag.toUpperCase(), textContent: '' }
    },
    createRange: () => ({
      selectNodeContents: () => {},
      getClientRects: () => [
        { left: 100, right: 420, top: 200, bottom: 224, width: 320, height: 24 },
        { left: 100, right: 260, top: 224, bottom: 248, width: 160, height: 24 },
      ],
    }),
    createTreeWalker: (_root: unknown, _what: number, filter: { acceptNode: (n: unknown) => number }) => {
      let yielded = false
      return {
        currentNode: null as unknown,
        nextNode() {
          if (yielded) return false
          yielded = true
          if (filter.acceptNode(textNode) === 1) {
            this.currentNode = textNode
            return true
          }
          return false
        },
      }
    },
  })

  return {
    docEvents,
    rootChildren,
    paragraph,
    getButtons: () => shadowButtons,
  }
}

describe('paragraph speech', () => {
  afterEach(() => {
    disableParagraphSpeech()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    speakMock.speakSentencesAndWait.mockReset()
    speakMock.stopSpeech.mockReset()
  })

  it('keeps all sentences together as one paragraph speech request', () => {
    const paragraph = buildParagraphSpeechText([
      '  First sentence.',
      ' Here is the next one?',
      ' And the last!  ',
    ])

    expect(paragraph).toBe('First sentence. Here is the next one? And the last!')
  })

  it('splits paragraph text into sentences without dropping punctuation', () => {
    expect(splitSentences('First sentence. Is this next? Yes!')).toEqual([
      'First sentence.',
      'Is this next?',
      'Yes!',
    ])
    expect(splitSentences('第一句。第二句！')).toEqual(['第一句。', '第二句！'])
  })

  it('positions floating button outside the right edge aligned with the first line', () => {
    const layout = computeFloatingButtonPosition({
      contentRect: { left: 200, right: 720, top: 180, bottom: 260, width: 520, height: 80 },
      firstLineRect: { top: 180, bottom: 204, height: 24 },
      buttonSize: { width: 28, height: 28 },
      viewport: { width: 1280, height: 800 },
      isPlaying: false,
    })

    expect(layout).toEqual({ left: 728, top: 178, visible: true })
  })

  it('clamps floating button inside viewport when paragraph reaches the right edge', () => {
    const layout = computeFloatingButtonPosition({
      contentRect: { left: 20, right: 1270, top: 100, bottom: 140, width: 1250, height: 40 },
      firstLineRect: { top: 100, bottom: 124, height: 24 },
      buttonSize: { width: 28, height: 28 },
      viewport: { width: 1280, height: 800 },
      isPlaying: false,
    })

    expect(layout).toEqual({ left: 1244, top: 98, visible: true })
  })

  it('pins floating button to viewport top for a tall scrolled paragraph', () => {
    const layout = computeFloatingButtonPosition({
      contentRect: { left: 100, right: 600, top: -120, bottom: 300, width: 500, height: 420 },
      firstLineRect: { top: -120, bottom: -96, height: 24 },
      buttonSize: { width: 28, height: 28 },
      viewport: { width: 1280, height: 800 },
      isPlaying: false,
    })

    expect(layout).toEqual({ left: 608, top: 8, visible: true })
  })

  it('hides offscreen idle button but keeps playing button reachable in viewport', () => {
    const base = {
      contentRect: { left: 100, right: 600, top: -200, bottom: -20, width: 500, height: 180 },
      firstLineRect: { top: -200, bottom: -176, height: 24 },
      buttonSize: { width: 28, height: 28 },
      viewport: { width: 1280, height: 800 },
    }

    expect(computeFloatingButtonPosition({ ...base, isPlaying: false }).visible).toBe(false)
    expect(computeFloatingButtonPosition({ ...base, isPlaying: true })).toEqual({
      left: 608,
      top: 8,
      visible: true,
    })
  })

  it('shows floating button on hover, keeps it visible while playing, and hides when toggled off', async () => {
    vi.useFakeTimers()
    let finishSpeech!: (result: SpeakResult) => void
    speakMock.speakSentencesAndWait.mockImplementation(
      () => new Promise<SpeakResult>((resolve) => { finishSpeech = resolve }),
    )

    const env = createFakeDom('Hello world. Second line!')
    configureParagraphSpeech({ ...defaultSettings, showParagraphSpeakButton: true })

    expect(env.rootChildren).toHaveLength(1)
    expect(env.getButtons()).toHaveLength(0)

    // 悬停段落时浮出按钮，不改动段落自身子节点
    env.docEvents.dispatch('mouseover', { target: env.paragraph })
    expect(env.paragraph.children).toHaveLength(0)
    expect(env.getButtons()).toHaveLength(1)
    const btn = env.getButtons()[0]!
    expect(btn.style.left).toBe('428px')
    expect(btn.style.top).toBe('198px')
    expect(btn.getAttribute('aria-pressed')).toBe('false')

    // 点击按钮开始朗读
    btn.dispatch('click', { preventDefault: vi.fn(), stopPropagation: vi.fn() })
    expect(speakMock.speakSentencesAndWait).toHaveBeenCalledWith(
      ['Hello world.', 'Second line!'],
      expect.objectContaining({ showParagraphSpeakButton: true }),
    )
    expect(btn.getAttribute('aria-pressed')).toBe('true')

    // 鼠标移走后，朗读中按钮仍保持显示
    env.docEvents.dispatch('mouseover', { target: { nodeType: 1, closest: () => null } })
    vi.advanceTimersByTime(500)
    expect(env.getButtons()).toHaveLength(1)

    // 朗读完成后自动隐藏
    finishSpeech('spoken')
    await Promise.resolve()
    await Promise.resolve()
    expect(env.getButtons()).toHaveLength(0)

    // 关闭开关时清理悬浮层且在非朗读状态下不误打断其他发音
    configureParagraphSpeech({ ...defaultSettings, showParagraphSpeakButton: false })
    expect(env.rootChildren).toHaveLength(0)
    expect(env.docEvents.listenerCount('mouseover')).toBe(0)
    expect(speakMock.stopSpeech).not.toHaveBeenCalled()
  })

  it('stops active paragraph speech when the switch is turned off', () => {
    speakMock.speakSentencesAndWait.mockImplementation(() => new Promise<SpeakResult>(() => {}))

    const env = createFakeDom('Read this paragraph.')
    configureParagraphSpeech({ ...defaultSettings, showParagraphSpeakButton: true })

    env.docEvents.dispatch('mouseover', { target: env.paragraph })
    const btn = env.getButtons()[0]!
    btn.dispatch('click', { preventDefault: vi.fn(), stopPropagation: vi.fn() })

    configureParagraphSpeech({ ...defaultSettings, showParagraphSpeakButton: false })
    expect(speakMock.stopSpeech).toHaveBeenCalledTimes(1)
    expect(env.getButtons()).toHaveLength(0)
  })
})
