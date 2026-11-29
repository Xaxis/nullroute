/**
 * @testing-library/react, with every async answer arriving late.
 *
 * The UI tests mock the daemon with functions passed as props, and a mock that
 * resolves in the same microtask hides a whole class of test bug: a `waitFor`
 * whose condition is already true before the answer lands, followed by an
 * assertion about the answer. The dice screen test waited for "of 256 bits",
 * which its placeholder already said, then asserted "5 of 256", and lost that
 * race only when the machine was busy. Twenty-one more had the same shape.
 * Each passed alone and failed one run in several under `make check`.
 *
 * This wraps every function prop, and `fetch`, so a returned promise settles
 * DELAY milliseconds late. A test that waits for the thing it then asserts is
 * unaffected. A test that races its fixture fails every time, which is when it
 * is cheap to fix.
 */
import { cloneElement, isValidElement } from 'react'
import { afterAll } from 'vitest'
import * as RTL from '../../../node_modules/@testing-library/react/dist/index.js'

export * from '../../../node_modules/@testing-library/react/dist/index.js'

const DELAY = Number(process.env['RACE_DELAY'] ?? 50)
const wrapped = new WeakMap()

const late = () => new Promise((resolve) => setTimeout(resolve, DELAY))

/**
 * Answers this shim is holding back, each due within DELAY.
 *
 * Without the shim an answer lands in the microtask after it is given, so no
 * answer outlives its test file. With it, a test that ends straight after a
 * click (asserting what a mock was called with, which is the behaviour under
 * test) leaves the answer in flight, and if that test is the file's last, the
 * answer lands after the file's DOM is torn down. React then reads `window`
 * and the run fails with "window is not defined" in a test that is correct,
 * one run in several, depending on how quickly teardown follows. That is the
 * shim's own artifact, so the shim delivers what it holds before the file
 * ends. An answer the mock never gives is not held and not waited for: a
 * screen left busy on purpose stays busy.
 */
const held = new Set()

afterAll(async () => {
  while (held.size > 0) {
    await Promise.all([...held])
    // Let the code awaiting each answer run before the DOM goes.
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
})

/** @param {unknown} value */
function isThenable(value) {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (/** @type {{ then?: unknown }} */ (value).then) === 'function'
  )
}

/** @param {(...args: unknown[]) => unknown} fn */
function delayed(fn) {
  const known = wrapped.get(fn)
  if (known !== undefined) return known
  /** @this {unknown} @param {unknown[]} args */
  const wrapper = function (...args) {
    const out = fn.apply(this, args)
    if (!isThenable(out)) return out
    return (async () => {
      const [settled] = await Promise.allSettled([out])
      const landing = late()
      held.add(landing)
      await landing
      held.delete(landing)
      if (settled.status === 'fulfilled') return settled.value
      throw settled.reason
    })()
  }
  wrapped.set(fn, wrapper)
  wrapped.set(wrapper, wrapper)
  return wrapper
}

/** @param {unknown} value @param {number} depth */
function wrapValue(value, depth) {
  if (typeof value === 'function') return delayed(/** @type {never} */ (value))
  if (isValidElement(value)) return wrapElement(value, depth)
  if (Array.isArray(value)) {
    return value.map((item) => (isValidElement(item) ? wrapElement(item, depth) : item))
  }
  return value
}

/** @param {import('react').ReactElement} element @param {number} depth */
function wrapElement(element, depth = 0) {
  if (depth > 6) return element
  const props = /** @type {Record<string, unknown>} */ (element.props)
  /** @type {Record<string, unknown>} */
  const next = {}
  let changed = false
  for (const [key, value] of Object.entries(props)) {
    const replaced = wrapValue(value, depth + 1)
    if (replaced !== value) changed = true
    next[key] = replaced
  }
  return changed ? cloneElement(element, next) : element
}

/** @param {import('react').ReactElement} ui @param {unknown} [options] */
export function render(ui, options) {
  if (typeof globalThis.fetch === 'function') {
    globalThis.fetch = /** @type {typeof fetch} */ (
      delayed(/** @type {never} */ (globalThis.fetch))
    )
  }
  const result = RTL.render(wrapElement(ui), /** @type {never} */ (options))
  const rerender = result.rerender
  return {
    ...result,
    /** @param {import('react').ReactElement} next */
    rerender: (next) => rerender(wrapElement(next)),
  }
}
