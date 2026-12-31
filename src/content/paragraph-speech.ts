import {
  SKIP_TAGS_BASE,
  SKIP_TAGS_CODE,
} from '../shared/constants'
import type { Settings } from '../shared/types'
import { speakSentencesAndWait, stopSpeech } from '../speech/speak'

const HOST_ID = 'leximark-paragraph-speak-host'
const BUTTON_SIZE = 28
const EDGE_GAP = 8
const VIEWPORT_PAD = 8
const HIDE_DELAY_MS = 280

const BLOCK_SELECTOR = [
  'p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  '[role="paragraph"]', '[data-testid="tweetText"]', 'shreddit-post-text-body',
].join(',')
const IGNORE_SELECTOR = [
  'button', 'input', 'select', 'textarea', '[role="button"]',
  '[contenteditable="true"]',
].join(',')
const SIDEBAR_SELECTOR = [
  'aside', 'nav', 'header',
].join(',')

const PLAY_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="M16 9.5a4 4 0 0 1 0 5" /><path d="M19 7a8 8 0 0 1 0 10" /></svg>`
const STOP_ICON_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>`

const FLOATING_CSS = `
:host {
  all: initial;
  position: fixed;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  z-index: 2147483645;
  pointer-events: none;
}
@keyframes lm-speak-in {
  from {
    opacity: 0;
    transform: translateY(3px) scale(0.94);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
.lm-speak-btn {
  all: unset;
  box-sizing: border-box;
  position: fixed;
  left: 0;
  top: 0;
  width: ${BUTTON_SIZE}px;
  height: ${BUTTON_SIZE}px;
  border-radius: 9999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  cursor: pointer;
  background: rgba(255, 253, 247, 0.96);
  color: #44403c;
  border: 1px solid rgba(28, 25, 23, 0.12);
  box-shadow: 0 4px 12px rgba(28, 25, 23, 0.14), 0 1px 3px rgba(28, 25, 23, 0.08);
  backdrop-filter: blur(6px);
  animation: lm-speak-in 140ms ease both;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
}
.lm-speak-btn:hover,
.lm-speak-btn:focus-visible {
  background: #ffffff;
  color: #c2410c;
  border-color: rgba(194, 65, 12, 0.35);
  box-shadow: 0 6px 16px rgba(28, 25, 23, 0.18), 0 2px 4px rgba(28, 25, 23, 0.08);
  transform: translateY(-1px);
}
.lm-speak-btn:focus-visible {
  outline: 2px solid rgba(194, 65, 12, 0.45);
  outline-offset: 2px;
}
.lm-speak-btn[data-playing="true"] {
  background: #c2410c;
  color: #ffffff;
  border-color: #9a3412;
  box-shadow: 0 6px 18px rgba(194, 65, 12, 0.35), 0 2px 4px rgba(28, 25, 23, 0.12);
}
.lm-speak-btn[data-playing="true"]:hover,
.lm-speak-btn[data-playing="true"]:focus-visible {
  background: #9a3412;
  color: #ffffff;
  border-color: #7c2d12;
}
.lm-speak-btn svg {
  width: 15px;
  height: 15px;
  display: block;
  flex-shrink: 0;
}
@media (prefers-color-scheme: dark) {
  .lm-speak-btn {
    background: rgba(28, 25, 23, 0.94);
    color: #e7e5e4;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.35);
  }
  .lm-speak-btn:hover,
  .lm-speak-btn:focus-visible {
    background: #292524;
    color: #fb923c;
    border-color: rgba(251, 146, 60, 0.45);
  }
  .lm-speak-btn[data-playing="true"] {
    background: #ea580c;
    color: #ffffff;
    border-color: #fb923c;
    box-shadow: 0 6px 18px rgba(234, 88, 12, 0.42), 0 2px 4px rgba(0, 0, 0, 0.4);
  }
  .lm-speak-btn[data-playing="true"]:hover,
  .lm-speak-btn[data-playing="true"]:focus-visible {
    background: #c2410c;
  }
}
@media (prefers-reduced-motion: reduce) {
  .lm-speak-btn {
    animation: none;
    transition: none;
  }
  .lm-speak-btn:hover,
  .lm-speak-btn:focus-visible {
    transform: none;
  }
}
`

export type RectBox = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

export type FloatingButtonLayout = {
  left: number
  top: number
  visible: boolean
}

let enabled = false
let currentSettings: Settings | null = null
let host: HTMLDivElement | null = null
let shadow: ShadowRoot | null = null
let listenersInstalled = false
let hoveredBlock: Element | null = null
let playingBlock: Element | null = null
let hoveredButtonBlock: Element | null = null
let hideTimer: number | null = null
let layoutFrame: number | null = null
let speechSessionId = 0

const buttons = new Map<Element, HTMLButtonElement>()

export function configureParagraphSpeech(settings: Settings): void {
  if (!settings.showParagraphSpeakButton) {
    disableParagraphSpeech()
    return
  }
  currentSettings = settings
  enabled = true
  ensureLayer()
  syncButtons()
}

export function disableParagraphSpeech(): void {
  enabled = false
  currentSettings = null
  clearHideTimer()
  cancelLayoutFrame()
  if (playingBlock) {
    speechSessionId++
    playingBlock = null
    stopSpeech()
  }
  hoveredBlock = null
  hoveredButtonBlock = null
  for (const button of buttons.values()) button.remove()
  buttons.clear()
  detachListeners()
  host?.remove()
  host = null
  shadow = null
}

export function cleanupDisconnectedParagraphSpeech(): void {
  if (!enabled) return
  let changed = false
  if (playingBlock && !playingBlock.isConnected) {
    speechSessionId++
    playingBlock = null
    stopSpeech()
    changed = true
  }
  if (hoveredBlock && !hoveredBlock.isConnected) {
    hoveredBlock = null
    changed = true
  }
  if (hoveredButtonBlock && !hoveredButtonBlock.isConnected) {
    hoveredButtonBlock = null
    changed = true
  }
  if (changed) {
    syncButtons()
  } else if (buttons.size > 0) {
    scheduleLayout()
  }
}

export function buildParagraphSpeechText(textParts: readonly string[]): string {
  return textParts.join('').trim()
}

export function splitSentences(text: string): string[] {
  const normalized = text.trim()
  if (!normalized) return []
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })
    return Array.from(segmenter.segment(normalized), ({ segment }) => segment.trim()).filter(Boolean)
  }
  return normalized.match(/[^.!?。！？]+[.!?。！？]+[”’"')\]]*|[^.!?。！？]+$/g)
    ?.map((sentence) => sentence.trim())
    .filter(Boolean) ?? [normalized]
}

export function computeFloatingButtonPosition(params: {
  contentRect: RectBox
  firstLineRect: Pick<RectBox, 'top' | 'bottom' | 'height'>
  buttonSize: { width: number; height: number }
  viewport: { width: number; height: number }
  isPlaying: boolean
}): FloatingButtonLayout {
  const { contentRect, firstLineRect, buttonSize, viewport, isPlaying } = params
  const offscreen =
    contentRect.bottom <= 0 ||
    contentRect.top >= viewport.height ||
    contentRect.right <= 0 ||
    contentRect.left >= viewport.width

  if (offscreen && !isPlaying) {
    return { left: 0, top: 0, visible: false }
  }

  const maxLeft = Math.max(VIEWPORT_PAD, viewport.width - buttonSize.width - VIEWPORT_PAD)
  const maxTop = Math.max(VIEWPORT_PAD, viewport.height - buttonSize.height - VIEWPORT_PAD)

  const preferredLeft = contentRect.right + EDGE_GAP
  const left = clamp(preferredLeft, VIEWPORT_PAD, maxLeft)

  const preferredTop =
    firstLineRect.top + (firstLineRect.height - buttonSize.height) / 2

  let top: number
  if (preferredTop < VIEWPORT_PAD && contentRect.bottom > VIEWPORT_PAD + buttonSize.height) {
    // 长段落顶部滚出视口时，按钮贴齐视口上沿，保持在可见段旁
    top = VIEWPORT_PAD
  } else {
    top = clamp(preferredTop, VIEWPORT_PAD, maxTop)
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    visible: true,
  }
}

function ensureLayer(): void {
  if (typeof document === 'undefined' || !document.documentElement) return
  if (!host) {
    host = document.createElement('div')
    host.id = HOST_ID
    shadow = host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = FLOATING_CSS
    shadow.appendChild(style)
    document.documentElement.appendChild(host)
  }
  if (!listenersInstalled) {
    document.addEventListener('mouseover', handleMouseOver, true)
    document.documentElement.addEventListener('mouseleave', handleDocumentMouseLeave)
    window.addEventListener('scroll', scheduleLayout, { capture: true, passive: true })
    window.addEventListener('resize', scheduleLayout, { passive: true })
    window.addEventListener('pagehide', handlePageHide)
    listenersInstalled = true
  }
}

function detachListeners(): void {
  if (!listenersInstalled) return
  document.removeEventListener('mouseover', handleMouseOver, true)
  document.documentElement?.removeEventListener('mouseleave', handleDocumentMouseLeave)
  window.removeEventListener('scroll', scheduleLayout, true)
  window.removeEventListener('resize', scheduleLayout)
  window.removeEventListener('pagehide', handlePageHide)
  listenersInstalled = false
}

function handleMouseOver(event: Event): void {
  if (!enabled || !currentSettings) return
  const target = event.target as Node | null
  if (!target) return
  if (host && (target === host || (typeof host.contains === 'function' && host.contains(target)))) {
    clearHideTimer()
    return
  }
  const element = target.nodeType === 1 ? (target as Element) : target.parentElement
  const block = findSpeechBlock(element, currentSettings.skipCodeBlocks)
  if (!block) {
    if (hoveredBlock && hoveredButtonBlock !== hoveredBlock) {
      scheduleHide()
    }
    return
  }
  clearHideTimer()
  if (hoveredBlock === block) return
  hoveredBlock = block
  syncButtons()
}

function handleDocumentMouseLeave(): void {
  if (!enabled) return
  if (!hoveredButtonBlock && hoveredBlock) {
    scheduleHide()
  }
}

function handlePageHide(): void {
  if (!playingBlock) return
  speechSessionId++
  playingBlock = null
  stopSpeech()
  syncButtons()
}

function scheduleHide(): void {
  clearHideTimer()
  hideTimer = window.setTimeout(() => {
    hideTimer = null
    if (hoveredButtonBlock && hoveredButtonBlock === hoveredBlock) return
    hoveredBlock = null
    syncButtons()
  }, HIDE_DELAY_MS)
}

function clearHideTimer(): void {
  if (hideTimer != null) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

function scheduleLayout(): void {
  if (!enabled || buttons.size === 0 || layoutFrame != null) return
  if (typeof requestAnimationFrame === 'function') {
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = null
      layoutButtons()
    })
  } else {
    layoutButtons()
  }
}

function cancelLayoutFrame(): void {
  if (layoutFrame != null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(layoutFrame)
  }
  layoutFrame = null
}

function syncButtons(): void {
  const keep = new Set<Element>()
  if (playingBlock) {
    if (!playingBlock.isConnected) {
      speechSessionId++
      playingBlock = null
      stopSpeech()
    } else {
      keep.add(playingBlock)
    }
  }
  if (hoveredBlock) {
    if (!hoveredBlock.isConnected) {
      hoveredBlock = null
    } else {
      keep.add(hoveredBlock)
    }
  }
  if (hoveredButtonBlock) {
    if (!hoveredButtonBlock.isConnected) {
      hoveredButtonBlock = null
    } else {
      keep.add(hoveredButtonBlock)
    }
  }

  for (const [block, button] of buttons) {
    if (keep.has(block)) continue
    button.remove()
    buttons.delete(block)
  }

  for (const block of keep) {
    const button = ensureButton(block)
    setButtonPlaying(button, block === playingBlock)
  }

  layoutButtons()
}

function ensureButton(block: Element): HTMLButtonElement {
  const existing = buttons.get(block)
  if (existing) return existing

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'lm-speak-btn'
  button.addEventListener('mouseenter', () => {
    hoveredButtonBlock = block
    if (hoveredBlock && hoveredBlock !== block) {
      hoveredBlock = null
      syncButtons()
    }
    clearHideTimer()
  })
  button.addEventListener('mouseleave', () => {
    if (hoveredButtonBlock === block) hoveredButtonBlock = null
    scheduleHide()
  })
  button.addEventListener('mousedown', (event) => {
    event.stopPropagation()
  })
  button.addEventListener('click', (event) => handleButtonClick(block, event))

  setButtonPlaying(button, block === playingBlock)
  shadow?.appendChild(button)
  buttons.set(block, button)
  return button
}

function handleButtonClick(block: Element, event: Event): void {
  event.preventDefault()
  event.stopPropagation()
  if (!enabled || !currentSettings) return

  if (playingBlock === block) {
    speechSessionId++
    playingBlock = null
    stopSpeech()
    syncButtons()
    return
  }

  const paragraph = extractParagraphSpeechText(block, currentSettings.skipCodeBlocks)
  if (!paragraph) {
    if (hoveredBlock === block) hoveredBlock = null
    if (hoveredButtonBlock === block) hoveredButtonBlock = null
    syncButtons()
    return
  }

  const sessionId = ++speechSessionId
  playingBlock = block
  syncButtons()
  void speakSentencesAndWait(splitSentences(paragraph), currentSettings).finally(() => {
    if (speechSessionId !== sessionId) return
    playingBlock = null
    syncButtons()
  })
}

function layoutButtons(): void {
  if (!enabled || buttons.size === 0) return
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const buttonSize = { width: BUTTON_SIZE, height: BUTTON_SIZE }

  for (const [block, button] of buttons) {
    if (!block.isConnected) {
      button.remove()
      buttons.delete(block)
      if (hoveredBlock === block) hoveredBlock = null
      if (hoveredButtonBlock === block) hoveredButtonBlock = null
      if (playingBlock === block) {
        speechSessionId++
        playingBlock = null
        stopSpeech()
      }
      continue
    }

    const measured = measureBlockRects(block)
    if (!measured) {
      button.style.display = 'none'
      continue
    }

    const pos = computeFloatingButtonPosition({
      contentRect: measured.contentRect,
      firstLineRect: measured.firstLineRect,
      buttonSize,
      viewport,
      isPlaying: block === playingBlock,
    })

    if (!pos.visible) {
      button.style.display = 'none'
      continue
    }
    button.style.display = ''
    button.style.left = `${pos.left}px`
    button.style.top = `${pos.top}px`
  }
}

function measureBlockRects(block: Element): {
  contentRect: RectBox
  firstLineRect: Pick<RectBox, 'top' | 'bottom' | 'height'>
} | null {
  const blockRect = toRectBox(block.getBoundingClientRect())
  let clientRects: RectBox[] = []
  if (typeof document.createRange === 'function') {
    try {
      const range = document.createRange()
      range.selectNodeContents(block)
      clientRects = Array.from(range.getClientRects())
        .map(toRectBox)
        .filter((r) => r.width > 0 && r.height > 0)
    } catch {
      clientRects = []
    }
  }

  if (clientRects.length > 0) {
    let left = Math.min(...clientRects.map((r) => r.left))
    let right = Math.max(...clientRects.map((r) => r.right))
    let top = Math.min(...clientRects.map((r) => r.top))
    let bottom = Math.max(...clientRects.map((r) => r.bottom))

    if (blockRect.width > 0 && blockRect.height > 0) {
      left = Math.max(left, blockRect.left)
      right = Math.min(right, blockRect.right)
      top = Math.max(top, blockRect.top)
      bottom = Math.min(bottom, blockRect.bottom)
    }

    const firstLineRects = clientRects.filter((r) => r.top <= top + 4)
    const firstLineHeight = Math.min(
      Math.max(...(firstLineRects.length > 0 ? firstLineRects : clientRects).map((r) => r.height)),
      48,
    )
    const width = Math.max(0, right - left)
    const height = Math.max(0, bottom - top)
    if (width > 0 && height > 0) {
      return {
        contentRect: { left, right, top, bottom, width, height },
        firstLineRect: { top, bottom: top + firstLineHeight, height: firstLineHeight },
      }
    }
  }

  if (blockRect.width <= 0 || blockRect.height <= 0) return null
  const firstLineHeight = Math.min(blockRect.height, 48)
  return {
    contentRect: blockRect,
    firstLineRect: {
      top: blockRect.top,
      bottom: blockRect.top + firstLineHeight,
      height: firstLineHeight,
    },
  }
}

function findSpeechBlock(element: Element | null, skipCode: boolean): Element | null {
  if (!element) return null
  if (element.closest(IGNORE_SELECTOR)) return null
  const block = element.closest(BLOCK_SELECTOR)
  if (!block) return null
  if (block.closest(SIDEBAR_SELECTOR)) return null
  if (block.querySelector(BLOCK_SELECTOR)) return null
  if (isSpeechTextSkipped(block, skipCode)) return null
  if (!extractParagraphSpeechText(block, skipCode)) return null
  return block
}

function extractParagraphSpeechText(block: Element, skipCode: boolean): string {
  const textNodes = collectEligibleTextNodes(block, skipCode)
  return buildParagraphSpeechText(textNodes.map(({ node }) => node.nodeValue ?? ''))
}

function collectEligibleTextNodes(root: Element, skipCode: boolean): Array<{ node: Text; length: number }> {
  const out: Array<{ node: Text; length: number }> = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = node as Text
      const parent = text.parentElement
      if (!text.nodeValue || !parent || !/[A-Za-z]/.test(text.nodeValue)) return NodeFilter.FILTER_REJECT
      if (parent.closest(IGNORE_SELECTOR) || isSpeechTextSkipped(parent, skipCode)) {
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    out.push({ node, length: node.nodeValue?.length ?? 0 })
  }
  return out
}

function isSpeechTextSkipped(element: Element, skipCode: boolean): boolean {
  let current: Element | null = element
  while (current && current !== document.body) {
    const tag = current.tagName.toLowerCase()
    if (SKIP_TAGS_BASE.has(tag) || (skipCode && SKIP_TAGS_CODE.has(tag))) return true
    if (current.matches(SIDEBAR_SELECTOR)) return true
    if ((current as HTMLElement).isContentEditable) return true
    current = current.parentElement
  }
  return false
}

function setButtonPlaying(button: HTMLButtonElement, playing: boolean): void {
  const prev = button.getAttribute('data-playing') === 'true'
  if (button.innerHTML && prev === playing) return
  button.innerHTML = playing ? STOP_ICON_SVG : PLAY_ICON_SVG
  button.setAttribute('data-playing', String(playing))
  button.setAttribute('aria-label', playing ? '停止朗读' : '朗读整段')
  button.title = playing ? '停止朗读' : '朗读整段'
  button.setAttribute('aria-pressed', String(playing))
}

function toRectBox(rect: DOMRect | DOMRectReadOnly): RectBox {
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
