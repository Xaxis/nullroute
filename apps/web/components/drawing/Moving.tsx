'use client'

import { useEffect, useRef, useState } from 'react'
import type { Prim } from '../../lib/drawing/model'
import { PARTS_VIEWBOX, partsFrame } from '../../lib/drawing/scenes'
import { Drawing } from './Drawing'

/**
 * The parts drawing in motion. It starts as the frame the server rendered, so
 * with no script, with reduced motion, or off screen it is that frame, and the
 * motion only ever moves through states the static drawing could show. It
 * ASSEMBLES with the scroll: apart as it comes into view, together as it
 * leaves, the same build the table lists.
 */

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduced(query.matches)
    const change = (e: MediaQueryListEvent): void => {
      setReduced(e.matches)
    }
    query.addEventListener('change', change)
    return () => {
      query.removeEventListener('change', change)
    }
  }, [])
  return reduced
}

function useOnScreen(ref: React.RefObject<Element | null>): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (el === null) return
    const io = new IntersectionObserver(([entry]) => {
      setOn(entry?.isIntersecting === true)
    })
    io.observe(el)
    return () => {
      io.disconnect()
    }
  }, [ref])
  return on
}

export function AssemblingBuild({ initial }: { initial: readonly Prim[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [prims, setPrims] = useState(initial)
  const reduced = useReducedMotion()
  const on = useOnScreen(ref)
  useEffect(() => {
    const el = ref.current
    if (reduced || !on || el === null) return
    let raf = 0
    let last = -1
    const tick = (): void => {
      const r = el.getBoundingClientRect()
      const vh = window.innerHeight
      // Apart while the drawing is being read, its middle anywhere below the
      // top half of the window; together as it scrolls off the top.
      const mid = r.top + r.height / 2
      const t = Math.min(1, Math.max(0, (mid - vh * 0.02) / (vh * 0.4)))
      const eased = 1 - (1 - t) * (1 - t)
      if (Math.abs(eased - last) > 0.002) {
        last = eased
        setPrims(partsFrame(eased).prims)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
    }
  }, [reduced, on])
  return (
    <div ref={ref}>
      <Drawing prims={prims} viewBox={PARTS_VIEWBOX} />
    </div>
  )
}
