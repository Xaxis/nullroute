'use client'

import { useEffect, useRef, useState } from 'react'
import type { Prim } from '../../lib/drawing/model'
import {
  HERO_VIEWBOX,
  HERO_YAW,
  PARTS_VIEWBOX,
  heroFrame,
  partsFrame,
} from '../../lib/drawing/scenes'
import { Drawing } from './Drawing'

/**
 * The two drawings in motion. Each starts as the frame the server rendered,
 * so with no script, with reduced motion, or off screen it is that frame, and
 * the motion only ever moves through states the static drawing could show.
 *
 * THE HERO TURNS, slowly and not far, so the build reads as an object with a
 * back to it. THE PARTS DRAWING ASSEMBLES with the scroll: apart as it comes
 * into view, together as it leaves, the same build the table lists.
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

/** Ten seconds out and back; eased, so it rests at either end. */
const PERIOD_MS = 20_000

export function TurningBuild({ initial }: { initial: readonly Prim[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [prims, setPrims] = useState(initial)
  const reduced = useReducedMotion()
  const on = useOnScreen(ref)
  useEffect(() => {
    if (reduced || !on) return
    let raf = 0
    const start = performance.now()
    const tick = (now: number): void => {
      const phase = ((now - start) % PERIOD_MS) / PERIOD_MS
      setPrims(heroFrame(HERO_YAW.rest + HERO_YAW.swing * Math.sin(phase * 2 * Math.PI)).prims)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
    }
  }, [reduced, on])
  return (
    <div ref={ref}>
      <Drawing prims={prims} viewBox={HERO_VIEWBOX} />
    </div>
  )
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
