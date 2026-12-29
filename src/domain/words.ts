/** Words that the messages and the answers have in common. */

import type { Time } from './contracts/vocabulary.ts'

export const capitalized = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

export const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`

export function list(parts: readonly string[], word: 'and' | 'or'): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} ${word} ${parts.at(-1)}`
}

export const timeWords = (time: Time): string => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** "1 minute", "119 minutes", "2 hours", "a day", "2 days". */
export function howLong(minutes: number): string {
  const [hours, days] = [Math.floor(minutes / 60), Math.floor(minutes / 1440)]
  if (hours < 2) return count(minutes, 'minute')
  if (days === 0) return `${hours} hours`
  return days === 1 ? 'a day' : `${days} days`
}

export const waitsFor = (party: string): string => (party === 'external' ? 'something outside' : `the ${party}`)

export function statusWords(status: string, waitingFor?: string): string {
  if (status === 'in-progress') return 'in progress'
  return status === 'waiting' && waitingFor !== undefined ? `waiting for ${waitsFor(waitingFor)}` : status
}
