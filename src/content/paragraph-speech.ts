import {
  PARAGRAPH_SPEAK_BUTTON_ATTR,
  SKIP_TAGS_BASE,
  SKIP_TAGS_CODE,
} from '../shared/constants'
import type { Settings } from '../shared/types'
import { speakSentencesAndWait, stopSpeech } from '../speech/speak'

const BLOCK_SELECTOR = [
  'p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  '[role="paragraph"]', '[data-testid="tweetText"]', 'shreddit-post-text-body',
].join(',')
const IGNORE_SELECTOR = [
  'button', 'input', 'select', 'textarea', '[role="button"]',
  '[contenteditable="true"]', `[${PARAGRAPH_SPEAK_BUTTON_ATTR}]`,
].join(',')
const SIDEBAR_SELECTOR = [
  'aside', 'nav', 'header',
].join(',')
const buttonText = new WeakMap<HTMLButtonElement, string>()
let activeButton: HTMLButtonElement | null = null

export function addParagraphSpeechButtons(
  root: Node,
  settings: Settings,
  processedBlocks = new Set<Element>(),
): void {
  for (const block of collectBlocks(root)) {
    if (processedBlocks.has(block)) continue
    processedBlocks.add(block)

    const textNodes = collectEligibleTextNodes(block, settings.skipCodeBlocks)
    const paragraph = buildParagraphSpeechText(textNodes.map(({ node }) => node.nodeValue ?? ''))
    const existing = block.querySelector<HTMLButtonElement>(`[${PARAGRAPH_SPEAK_BUTTON_ATTR}]`)
    if (!paragraph) {
      existing?.remove()
      continue
    }
    if (existing && buttonText.get(existing) === paragraph) continue
    existing?.remove()

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'leximark-paragraph-speak'
    button.setAttribute(PARAGRAPH_SPEAK_BUTTON_ATTR, '')
    button.setAttribute('aria-label', '朗读整段')
    button.title = '朗读整段'
    button.textContent = '🔊'
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (activeButton === button) {
        stopSpeech()
        return
      }
      setButtonPlaying(activeButton, false)
      activeButton = button
      setButtonPlaying(button, true)
      void speakSentencesAndWait(splitSentences(paragraph), settings).finally(() => {
        if (activeButton !== button) return
        activeButton = null
        setButtonPlaying(button, false)
      })
    })
    buttonText.set(button, paragraph)
    block.appendChild(button)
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

export function removeParagraphSpeechButtons(): void {
  document.querySelectorAll(`[${PARAGRAPH_SPEAK_BUTTON_ATTR}]`).forEach((button) => button.remove())
}

function collectBlocks(root: Node): Element[] {
  const blocks: Element[] = []
  if (root instanceof Element) {
    const containingBlock = root.closest(BLOCK_SELECTOR)
    if (containingBlock) blocks.push(containingBlock)
  }
  if ('querySelectorAll' in root) {
    blocks.push(...Array.from((root as ParentNode).querySelectorAll(BLOCK_SELECTOR)))
  }
  return blocks.filter((block) =>
    !block.closest(SIDEBAR_SELECTOR) &&
    block.closest(BLOCK_SELECTOR) === block &&
    !block.querySelector(BLOCK_SELECTOR),
  )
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

function setButtonPlaying(button: HTMLButtonElement | null, playing: boolean): void {
  if (!button) return
  button.textContent = playing ? '⏹' : '🔊'
  button.setAttribute('aria-label', playing ? '停止朗读' : '朗读整段')
  button.title = playing ? '停止朗读' : '朗读整段'
  button.setAttribute('aria-pressed', String(playing))
}
