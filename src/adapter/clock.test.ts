/** What happens by itself: that the timers run and stop, and what comes of a pass that
 *  is late or can't write. What is due when is held by the domain's own suites. */

import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOUR, MINUTE, openDojo, until } from './fixture.ts'

const DAY = 24 * HOUR

/** A task that the sensei is told about a day later. */
async function withTask(options: Parameters<typeof openDojo>[0] = {}) {
  const dojo = await openDojo(options)
  await dojo.connect('sensei', 'sensei')
  await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
  await dojo.do('sensei', 'assign_task', { taskId: 1, owner: 'sensei' })
  await dojo.read('sensei')
  return dojo
}

describe('the timers', () => {
  test('run by themselves, and a server that was stopped does nothing more', async () => {
    const dojo = await withTask({ startTimers: true, attention: { notifyTickMs: 5, superviseTickMs: 5 } })
    dojo.later(DAY + HOUR)
    await until(() => dojo.events('task-reminder')[0])
    await until(() => dojo.activity().find((line) => line.kind === 'announced'))
    // Or no second list would be due.
    await dojo.read('sensei')
    await dojo.stop()
    const before = [dojo.events(), dojo.activity()]
    dojo.later(2 * DAY)
    await Bun.sleep(50)
    expect([dojo.events(), dojo.activity()]).toEqual(before)
  })

  test('don’t start with waits that get shorter', async () => {
    const attention = { notifier: { nudgeIntervalMs: MINUTE, backoffMs: [5 * MINUTE, 2 * MINUTE] } }
    await expect(openDojo({ attention })).rejects.toThrow(/shrinking/)
  })
})

describe('how long things wait', () => {
  test('can be set with the variables', async () => {
    process.env.JEAN_DAILY_REMINDER_MS = String(2 * HOUR)
    try {
      const dojo = await withTask()
      await dojo.pass(HOUR)
      expect(dojo.events('task-reminder')).toEqual([])
      await dojo.pass(2 * HOUR)
      expect(dojo.events('task-reminder')).not.toEqual([])
    } finally {
      delete process.env.JEAN_DAILY_REMINDER_MS
    }
  })
})

describe('a pass', () => {
  test('that comes much too late says so once: the computer was asleep', async () => {
    const dojo = await openDojo()
    const jumps = () => dojo.said.filter((line) => line.includes('clock jumped'))
    await dojo.pass(3 * MINUTE)
    expect(jumps()).toEqual([])
    dojo.later(44 * MINUTE)
    await dojo.pass(3 * MINUTE)
    expect(jumps()).toEqual([expect.stringContaining('clock jumped 2700s')])
  })

  test('that can’t write says so, and the next one makes up for it', async () => {
    const dojo = await withTask()
    const log = join(dojo.dir, 'history.jsonl')
    const kept = await Bun.file(log).text()
    rmSync(log)
    mkdirSync(log)
    dojo.later(DAY + HOUR)
    await dojo.server().tick()
    expect(dojo.said.join('')).toContain('EISDIR')
    rmSync(log, { recursive: true })
    writeFileSync(log, kept)
    await dojo.server().tick()
    expect(dojo.events('task-reminder')).toHaveLength(1)
    expect((await dojo.read('sensei')).at(-1)?.text).toContain('Dark mode')
  })
})
