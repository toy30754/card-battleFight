/** 記住會捲動的區塊。整頁 innerHTML 重畫後，還在畫面上的錨點要補回原位。 */

const ANCHOR_ID = /^[a-z0-9_-]+$/i

function offset(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

export function readScrollAnchors(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return []
  const anchors = []
  for (const el of root.querySelectorAll('[data-scroll-anchor]')) {
    const id = el.getAttribute('data-scroll-anchor')
    if (!ANCHOR_ID.test(id || '')) continue
    anchors.push({ id, top: offset(el.scrollTop), left: offset(el.scrollLeft) })
  }
  return anchors
}

export function writeScrollAnchors(root, anchors) {
  if (!root || typeof root.querySelector !== 'function' || !Array.isArray(anchors)) return
  for (const anchor of anchors) {
    if (!anchor || !ANCHOR_ID.test(anchor.id || '')) continue
    const el = root.querySelector(`[data-scroll-anchor="${anchor.id}"]`)
    if (!el) continue
    el.scrollTop = offset(anchor.top)
    el.scrollLeft = offset(anchor.left)
  }
}
