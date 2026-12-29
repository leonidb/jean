/** The fields of a tool or an address, and the check of what a caller gives for them. */

import { list } from '../words.ts'
import type { Kind } from './kinds.ts'

export type Field = {
  kind: Kind
  isRequired: boolean
  /** What the caller gets who leaves it out. */
  otherwise?: unknown
}

export type Fields = Readonly<Record<string, Field>>

export const must = (kind: Kind): Field => ({ kind, isRequired: true })
export const may = (kind: Kind, otherwise?: unknown): Field => ({ kind, isRequired: false, otherwise })

export const quoted = (names: readonly string[], word: 'and' | 'or'): string =>
  list(
    names.map((name) => `\`${name}\``),
    word,
  )

export function noSuchField(what: string, field: string, names: readonly string[]): string {
  const there = names.length === 0 ? 'It has none.' : `Its fields: ${names.join(', ')}.`
  return `${what} has no field \`${field}\`. ${there}`
}

/** The values, or a text that says what is wrong. `what` is the tool or the address.
 *  `asText`: from an address, where every value is text. */
export function readFields(
  what: string,
  fields: Fields,
  given: Readonly<Record<string, unknown>>,
  asText = false,
): Record<string, unknown> | string {
  const names = Object.keys(fields)
  const isLeftOut = (name: string) => given[name] === undefined || fields[name]?.kind.isEmpty?.(given[name])

  const unknown = Object.keys(given).find((name) => !names.includes(name))
  if (unknown !== undefined) return noSuchField(what, unknown, names)
  const missing = names.filter((name) => fields[name]?.isRequired && isLeftOut(name))
  if (missing.length > 0) return `${what} needs ${quoted(missing, 'and')}.`

  const values: Record<string, unknown> = {}
  for (const [name, { kind, otherwise }] of Object.entries(fields)) {
    if (isLeftOut(name)) {
      if (otherwise !== undefined) values[name] = otherwise
      continue
    }
    const value = given[name]
    const checked = kind.read(asText && typeof value === 'string' && kind.fromText ? kind.fromText(value) : value)
    if (checked === undefined) return kind.wrong(name)
    values[name] = checked
  }
  return values
}
