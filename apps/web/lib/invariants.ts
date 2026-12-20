import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readRepoFile, REPO_ROOT } from './repo'
import { repoBlobUrl } from './site'

/**
 * Where each invariant is defined, for the docs to link to.
 *
 * A page that cites INV-PROV-36 asks the reader to take it that the
 * invariant exists and says what the sentence around it says. A link to its
 * statement, and the tests listed under it, lets them check instead. Three
 * places define invariants: the spec files under packages/ that `make verify`
 * binds to tests, the provisioning profiles check-profiles asserts against a
 * built image, and the threat model's table, for the few enforced by lint or
 * a CI drill and the planned ones. The first that defines an id is its home.
 */
export type InvariantHome =
  { readonly kind: 'file'; readonly url: string } | { readonly kind: 'threat-model' }

const DEFINITION = /^\s*- id: (INV-[A-Z]+-\d+)\s*$/
const TABLE_ROW = /^\| (INV-[A-Z]+-\d+) \|/

function defineFrom(path: string, homes: Map<string, InvariantHome>): void {
  readRepoFile(path)
    .split('\n')
    .forEach((line, index) => {
      const id = DEFINITION.exec(line)?.[1]
      if (id === undefined || homes.has(id)) return
      homes.set(id, { kind: 'file', url: `${repoBlobUrl(path)}#L${String(index + 1)}` })
    })
}

function yamlUnder(dir: string, suffix: string): string[] {
  return readdirSync(join(REPO_ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((rel) => rel.endsWith(suffix) && !rel.split('/').includes('node_modules'))
    .map((rel) => `${dir}/${rel}`)
    .sort()
}

let cached: ReadonlyMap<string, InvariantHome> | undefined

export function invariantHomes(): ReadonlyMap<string, InvariantHome> {
  if (cached !== undefined) return cached
  const homes = new Map<string, InvariantHome>()
  for (const path of yamlUnder('packages', '.spec.yaml')) defineFrom(path, homes)
  for (const path of yamlUnder('provisioning/profiles', '.yaml')) defineFrom(path, homes)
  for (const line of readRepoFile('docs/THREAT-MODEL.md').split('\n')) {
    const id = TABLE_ROW.exec(line)?.[1]
    if (id !== undefined && !homes.has(id)) homes.set(id, { kind: 'threat-model' })
  }
  cached = homes
  return homes
}
