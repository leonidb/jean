/** What a field of a tool can hold, and how a value for it is read. */

import { inUtc } from '../times.ts'
import { list } from '../words.ts'

export type Kind = {
  schema: Readonly<Record<string, unknown>>
  /** The value as the command gets it. Undefined: it is wrong. */
  read: (given: unknown) => unknown
  /** What an address has, as a value. Without it the kind doesn't stand in one. */
  fromText?: (text: string) => unknown
  /** Given, but counts as left out. */
  isEmpty?: (given: unknown) => boolean
  wrong: (field: string) => string
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isWhole = (value: unknown): value is number => Number.isSafeInteger(value)
const wholeFrom = (text: string): unknown => (/^\d+$/.test(text) ? Number(text) : text)
const isEmptyText = (value: unknown): boolean => isText(value) && value.trim() === ''
const isEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0
const listOf = (value: unknown, isOne: (item: unknown) => boolean): unknown =>
  Array.isArray(value) && value.length > 0 && value.every(isOne) ? value : undefined

export const TEXT: Kind = {
  schema: { type: 'string' },
  read: (given) => (isText(given) ? given : undefined),
  isEmpty: isEmptyText,
  wrong: (field) => `\`${field}\` is text.`,
}

export const TEXT_OR_NULL: Kind = {
  ...TEXT,
  schema: { type: ['string', 'null'] },
  read: (given) => (isText(given) || given === null ? given : undefined),
}

export const NUMBER: Kind = {
  schema: { type: 'integer' },
  read: (given) => (isWhole(given) ? given : undefined),
  fromText: wholeFrom,
  wrong: (field) => `\`${field}\` is a whole number.`,
}

export const numberTo = (most: number): Kind => ({
  ...NUMBER,
  schema: { type: 'integer', minimum: 1, maximum: most },
  read: (given) => (isWhole(given) && given >= 1 && given <= most ? given : undefined),
  wrong: (field) => `\`${field}\` is a whole number from 1 to ${most}.`,
})

export const YES_OR_NO: Kind = {
  schema: { type: 'boolean' },
  read: (given) => (typeof given === 'boolean' ? given : undefined),
  fromText: (text) => (text === 'true' ? true : text === 'false' ? false : text),
  wrong: (field) => `\`${field}\` is true or false.`,
}

export const oneOf = (...values: readonly string[]): Kind => ({
  schema: { type: 'string', enum: values },
  read: (given) => (values.includes(given as string) ? given : undefined),
  wrong: (field) => `\`${field}\` is ${list(values, 'or')}.`,
})

export const TIME: Kind = {
  schema: { type: 'string', format: 'date-time' },
  read: (given) => (isText(given) ? inUtc(given) : undefined),
  wrong: (field) => `\`${field}\` needs a time with its offset, such as 2027-01-15T09:00:00+01:00.`,
}

export const IDS: Kind = {
  schema: { type: 'array', items: { type: 'integer' } },
  read: (given) => listOf(given, isWhole),
  fromText: (text) => text.split(',').map(wholeFrom),
  wrong: (field) => `\`${field}\` is a list of ids, such as [412, 415].`,
}

export const PATHS: Kind = {
  schema: { type: 'array', items: { type: 'string' } },
  read: (given) => listOf(given, (path) => isText(path) && path.startsWith('/')),
  isEmpty: isEmptyList,
  wrong: (field) => `\`${field}\` is a list of full paths, such as ["/tmp/login.png"].`,
}

const isPair = (given: unknown): boolean => {
  const { id, code } = Object(given) as { id?: unknown; code?: unknown }
  return isWhole(id) && isText(code) && !isEmptyText(code)
}

/** Messages to clear. */
export const pairs = (id: string, code: string): Kind => ({
  schema: {
    type: 'array',
    items: {
      type: 'object',
      properties: { id: { type: 'integer', description: id }, code: { type: 'string', description: code } },
      required: ['id', 'code'],
      additionalProperties: false,
    },
  },
  read: (given) => listOf(given, isPair),
  isEmpty: isEmptyList,
  wrong: () => 'Every message needs its `id` and its `code`. Nothing was cleared.',
})

/** Without the "/" it could name another server. */
export const API_PATH: Kind = {
  ...TEXT,
  read: (given) => (isText(given) && given.startsWith('/') ? given : undefined),
  wrong: (field) => `\`${field}\` starts with "/", such as "/agents".`,
}

export const OBJECT: Kind = {
  schema: { type: 'object' },
  read: (given) => (typeof given === 'object' && given !== null && !Array.isArray(given) ? given : undefined),
  wrong: (field) => `\`${field}\` is a JSON object.`,
}
