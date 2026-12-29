import type { Time } from '../contracts/vocabulary.ts'

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** "3 March", with the year if that isn't this year. In UTC. */
export function dayWords(time: Time, now: number): string {
  const at = new Date(time)
  const year = at.getUTCFullYear()
  return year === new Date(now).getUTCFullYear() ? DAY.format(at) : `${DAY.format(at)} ${year}`
}
