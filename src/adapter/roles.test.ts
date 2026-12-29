/** The table of roles in `sessions.ts` doesn't compile unless it names every role of the
 *  vocabulary. If `AgentRole` became as wide as `string`, it would, so this reads the
 *  roles out of the vocabulary's source. */

import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { ROLE_NAMES } from './sessions.ts'

const VOCABULARY = resolve(import.meta.dir, '../domain/contracts/vocabulary.ts')

describe('the adapter’s role list against the vocabulary’s', () => {
  test('every role the vocabulary declares is in the table', async () => {
    const source = await Bun.file(VOCABULARY).text()
    const declaration = source.match(/export type AgentRole =([^\n]*(?:\n\s*\|[^\n]*)*)/)?.[1]
    expect(declaration, 'AgentRole is no longer a plain union — the table has stopped constraining').toBeDefined()

    const declared = [...(declaration ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1] as string)
    expect(declared.length).toBeGreaterThan(0) // anti-vacuity: the regex found a union, not an empty match
    expect<string[]>([...ROLE_NAMES].sort()).toEqual(declared.sort())
  })
})
