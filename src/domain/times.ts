/** Times that somebody wrote by hand. */

import type { Time } from './contracts/vocabulary.ts'

const WITH_OFFSET = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/

/** In UTC. Undefined if it is no time, or has no offset: nobody could say when it is. */
export function inUtc(text: string): Time | undefined {
  const day = WITH_OFFSET.exec(text)?.[1]
  const at = new Date(text)
  if (day === undefined || Number.isNaN(at.getTime())) return undefined
  // February 30 would become March 2.
  return new Date(day).toISOString().startsWith(day) ? at.toISOString() : undefined
}
