import { isWrapping } from './highlighter'
import { PARAGRAPH_SPEAK_BUTTON_ATTR, SCAN_DEBOUNCE_MS } from '../shared/constants'

/**
 * 监听 DOM 变化触发增量扫描。
 * - debounce，避免动画/批量更新引爆
 * - wrap 期间忽略自反馈
 */
export function startMutationObserver(onChange: (nodes: Node[]) => void): () => void {
  let pending: Node[] = []
  let timer: number | null = null
  let hasMutation = false

  const flush = () => {
    timer = null
    const batch = pending
    pending = []
    if (batch.length > 0 || hasMutation) onChange(batch)
    hasMutation = false
  }

  const schedule = () => {
    if (timer != null) return
    timer = window.setTimeout(flush, SCAN_DEBOUNCE_MS)
  }

  const observer = new MutationObserver((mutations) => {
    if (isWrapping()) return
    for (const m of mutations) {
      if (isOnlyParagraphButtons(m)) continue
      hasMutation = true
      if (m.type === 'characterData') {
        const t = m.target as Text
        if (t.parentElement) pending.push(t.parentElement)
      } else if (m.type === 'childList') {
        m.addedNodes.forEach((n) => {
          // 文本节点直接放，元素节点也放进来再 collect
          pending.push(n)
        })
      }
    }
    if (pending.length > 0 || hasMutation) schedule()
  })

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })

  return () => {
    observer.disconnect()
    if (timer != null) {
      clearTimeout(timer)
      timer = null
    }
  }
}

function isOnlyParagraphButtons(mutation: MutationRecord): boolean {
  if (mutation.type !== 'childList') return false
  const changed = [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)]
  return changed.length > 0 && changed.every((node) =>
    node.nodeType === 1
      ? (node as Element).hasAttribute(PARAGRAPH_SPEAK_BUTTON_ATTR)
      : node.parentElement?.hasAttribute(PARAGRAPH_SPEAK_BUTTON_ATTR) ?? false,
  )
}
