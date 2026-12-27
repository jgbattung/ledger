import { useLayoutEffect, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'

/** In-memory only: a reload starts at the top, which is what a reload should do. */
const positions = new Map<string, number>()

function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    const overflowY = getComputedStyle(el).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return el
  }
  return null
}

/**
 * Keeps the scroll offset of the nearest scrollable ancestor of `ref` per
 * history entry (`location.key`), so Back from a page opened out of a long
 * list lands where the user left. Needed because the app shell's `<main>`
 * scrolls, not the window, so the router's own scroll restoration does not
 * apply. The offset is recorded as it changes (the shell can already be torn
 * down by the time an unmount cleanup runs) and restored before first paint.
 * A page whose list loads later passes `ready` false until it has rendered.
 * An entry with nothing saved keeps the present offset, so replacing the URL
 * (which changes the key) does not lose the place. A new entry whose URL has a
 * `#section` starts with that element in view, since the browser only follows a
 * hash when the window scrolls; a saved offset still wins (LG-071).
 */
export function useScrollRestore(ref: RefObject<HTMLElement | null>, ready = true) {
  const { key, hash } = useLocation()

  useLayoutEffect(() => {
    if (!ready) return
    const scroller = scrollParent(ref.current)
    if (!scroller) return
    const saved = positions.get(key)
    if (saved !== undefined) scroller.scrollTop = saved
    else {
      if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.()
      positions.set(key, scroller.scrollTop)
    }
    const onScroll = () => positions.set(key, scroller.scrollTop)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [key, hash, ref, ready])
}
