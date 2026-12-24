#!/usr/bin/env node
/**
 * Every package the device's source imports is declared by the package that
 * imports it, at an exact version.
 *
 * WHAT WENT WRONG WITHOUT THIS. packages/core signs messages with
 * `@noble/curves` directly (message/sign.ts, legacy.ts, verify.ts) and never
 * declared it. It resolved only because @scure/bip32 and @scure/btc-signer
 * pull it in, so its version was whatever they pinned. Dependabot proposes
 * updates for declared dependencies, and the signing curve library is not
 * one, so the December bump of the @scure packages moved it from 2.4.0 to
 * 2.5.0 with no line in any package.json saying so. The lockfile and the
 * manifest root still moved, which is why nothing shipped unseen, but a
 * reviewer reading the pull request's package.json diff would not have seen
 * the one library that computes signatures change. The daemon did the same
 * with @scure/base and @scure/btc-signer, through @nullroute/core.
 *
 * Only `src/` is read: that is what ships. Tests live in each package's
 * `test/` and may use the root's development dependencies. The frontend is
 * bundled by Vite at build time, so for it a development dependency counts;
 * everywhere else the import must be in `dependencies`, because that is what
 * Node resolves on the device.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const PACKAGES = join(ROOT, 'packages')
/** Packages whose source reaches the device as a bundle, not as node_modules. */
const BUNDLED = new Set(['ui'])
const SOURCE = /\.(ts|tsx|mts|js|mjs)$/

/** Every source file under a directory. */
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return SOURCE.test(entry.name) ? [path] : []
  })
}

/**
 * The package a bare specifier names: `@scope/name` or `name`, without a
 * subpath. Relative paths and `node:` builtins name no package.
 */
function packageOf(specifier) {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) {
    return null
  }
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? null)
}

/**
 * Every module specifier a file imports or re-exports, static or dynamic, as
 * TypeScript's own pre-processor reads it. A regular expression was tried
 * first and took `'import'` in `setMode('import')` for an import.
 */
function specifiers(source) {
  return ts.preProcessFile(source, true, true).importedFiles.map((file) => file.fileName)
}

const problems = []
let imports = 0
for (const name of readdirSync(PACKAGES)) {
  const manifest = JSON.parse(readFileSync(join(PACKAGES, name, 'package.json'), 'utf8'))
  const declared = { ...(manifest.dependencies ?? {}) }
  if (BUNDLED.has(name)) Object.assign(declared, manifest.devDependencies ?? {})
  const all = { ...(manifest.dependencies ?? {}), ...(manifest.devDependencies ?? {}) }

  // save-exact in .npmrc covers `npm install`; a hand-edited range does not
  // go through it, and a range lets a fresh install pick a version the
  // lockfile review never saw.
  for (const [dep, version] of Object.entries(all)) {
    if (!/^\d+\.\d+\.\d+$/.test(version) && !String(version).startsWith('file:')) {
      if (dep.startsWith('@nullroute/') && version === '*') continue
      problems.push(
        `packages/${name}/package.json pins ${dep} at "${version}", not an exact version`
      )
    }
  }

  const missing = new Map()
  for (const file of files(join(PACKAGES, name, 'src'))) {
    for (const specifier of specifiers(readFileSync(file, 'utf8'))) {
      const pkg = packageOf(specifier)
      if (pkg === null || pkg === manifest.name) continue
      imports += 1
      if (!(pkg in declared)) {
        const where = missing.get(pkg) ?? []
        where.push(file.slice(ROOT.length))
        missing.set(pkg, where)
      }
    }
  }
  for (const [pkg, where] of missing) {
    const kind = BUNDLED.has(name) ? 'dependencies or devDependencies' : 'dependencies'
    problems.push(
      `packages/${name} imports ${pkg} without declaring it in ${kind} (${[...new Set(where)].join(', ')})`
    )
  }
}

if (imports === 0) {
  console.error('check-declared-deps: found no imports at all, so this check is blind.')
  process.exit(1)
}
if (problems.length > 0) {
  console.error(
    'check-declared-deps: a device package does not declare what it imports, or not exactly.\n'
  )
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}
console.log(
  `check-declared-deps: ${imports} imports across packages/*/src, each declared at an exact version`
)
