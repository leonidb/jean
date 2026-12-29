import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore, fileSnapshotBackend, jsonlBackend, memoryBackend, memorySnapshotBackend } from './store.ts'
import type { EventFormat, StoreBackend, StoredEvent } from './types.ts'

/** One format, nothing to translate. */
const PLAIN: EventFormat = { number: 1, upToDate: (event) => event }

// ── memoryBackend ────────────────────────────────────────────────

describe('memoryBackend', () => {
  test('starts empty', async () => {
    const b = memoryBackend()
    expect(await b.readAll()).toEqual([])
    expect(await b.lastId()).toBe(0)
  })

  test('append and readAll', async () => {
    const b = memoryBackend()
    await b.append({ id: 1, stream: 's', type: 't', ts: '', data: {} })
    await b.append({ id: 2, stream: 's', type: 't', ts: '', data: {} })
    const all = await b.readAll()
    expect(all.length).toBe(2)
    expect(all[0]?.id).toBe(1)
    expect(all[1]?.id).toBe(2)
  })

  test('lastId returns highest', async () => {
    const b = memoryBackend()
    await b.append({ id: 1, stream: 's', type: 't', ts: '', data: {} })
    await b.append({ id: 5, stream: 's', type: 't', ts: '', data: {} })
    expect(await b.lastId()).toBe(5)
  })

  test('readAll returns copies', async () => {
    const b = memoryBackend()
    await b.append({ id: 1, stream: 's', type: 't', ts: '', data: {} })
    const a = await b.readAll()
    const c = await b.readAll()
    expect(a).not.toBe(c)
  })
})

// ── jsonlBackend ─────────────────────────────────────────────────

const JSONL_PATH = '/tmp/jean-test-es-store.jsonl'

describe('jsonlBackend', () => {
  beforeEach(() => {
    try {
      unlinkSync(JSONL_PATH)
    } catch {}
  })
  afterEach(() => {
    try {
      unlinkSync(JSONL_PATH)
    } catch {}
  })

  test('starts empty when file missing', async () => {
    const b = jsonlBackend(JSONL_PATH)
    expect(await b.readAll()).toEqual([])
    expect(await b.lastId()).toBe(0)
  })

  test('append creates file and round-trips', async () => {
    const b = jsonlBackend(JSONL_PATH)
    await b.append({ id: 1, stream: 'test', type: 'ping', ts: '2026-01-01T00:00:00Z', data: { msg: 'hello' } })
    const all = await b.readAll()
    expect(all.length).toBe(1)
    expect(all[0]?.data).toEqual({ msg: 'hello' })
  })

  test('multiple appends are separate lines', async () => {
    const b = jsonlBackend(JSONL_PATH)
    await b.append({ id: 1, stream: 's', type: 't', ts: '', data: 'a' })
    await b.append({ id: 2, stream: 's', type: 't', ts: '', data: 'b' })
    await b.append({ id: 3, stream: 's', type: 't', ts: '', data: 'c' })
    const all = await b.readAll()
    expect(all.length).toBe(3)
    expect(await b.lastId()).toBe(3)
  })

  test('lastId reads from file', async () => {
    const b = jsonlBackend(JSONL_PATH)
    await b.append({ id: 10, stream: 's', type: 't', ts: '', data: null })
    // Fresh backend reads from file
    const b2 = jsonlBackend(JSONL_PATH)
    expect(await b2.lastId()).toBe(10)
  })
})

// ── createStore ──────────────────────────────────────────────────

function storeTests(name: string, makeBackend: () => StoreBackend) {
  describe(`createStore (${name})`, () => {
    test('append assigns sequential ids', async () => {
      const store = createStore(makeBackend(), PLAIN)
      const e1 = await store.append({ stream: 's', type: 't', data: 'a' })
      const e2 = await store.append({ stream: 's', type: 't', data: 'b' })
      const e3 = await store.append({ stream: 's', type: 't', data: 'c' })
      expect(e1.id).toBe(1)
      expect(e2.id).toBe(2)
      expect(e3.id).toBe(3)
    })

    test('append assigns ts', async () => {
      const store = createStore(makeBackend(), PLAIN)
      const e = await store.append({ stream: 's', type: 't', data: null })
      expect(e.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    })

    test('read returns all events', async () => {
      const store = createStore(makeBackend(), PLAIN)
      await store.append({ stream: 'a', type: 'x', data: 1 })
      await store.append({ stream: 'b', type: 'y', data: 2 })
      const all = await store.read()
      expect(all.length).toBe(2)
    })

    test('read with stream filter', async () => {
      const store = createStore(makeBackend(), PLAIN)
      await store.append({ stream: 'a', type: 'x', data: 1 })
      await store.append({ stream: 'b', type: 'y', data: 2 })
      await store.append({ stream: 'a', type: 'z', data: 3 })
      const filtered = await store.read({ stream: 'a' })
      expect(filtered.length).toBe(2)
      expect(filtered.every((e) => e.stream === 'a')).toBe(true)
    })

    test('read with afterId filter', async () => {
      const store = createStore(makeBackend(), PLAIN)
      await store.append({ stream: 's', type: 't', data: 1 })
      await store.append({ stream: 's', type: 't', data: 2 })
      await store.append({ stream: 's', type: 't', data: 3 })
      const after = await store.read({ afterId: 1 })
      expect(after.length).toBe(2)
      expect(after[0]?.id).toBe(2)
    })

    test('read with types filter', async () => {
      const store = createStore(makeBackend(), PLAIN)
      await store.append({ stream: 's', type: 'add', data: 1 })
      await store.append({ stream: 's', type: 'remove', data: 2 })
      await store.append({ stream: 's', type: 'add', data: 3 })
      const adds = await store.read({ types: ['add'] })
      expect(adds.length).toBe(2)
    })

    test('read with combined filters', async () => {
      const store = createStore(makeBackend(), PLAIN)
      await store.append({ stream: 'a', type: 'add', data: 1 })
      await store.append({ stream: 'a', type: 'remove', data: 2 })
      await store.append({ stream: 'b', type: 'add', data: 3 })
      const result = await store.read({ stream: 'a', types: ['add'] })
      expect(result.length).toBe(1)
      expect(result[0]?.data).toBe(1)
    })

    test('lastId returns current counter', async () => {
      const store = createStore(makeBackend(), PLAIN)
      expect(await store.lastId()).toBe(0)
      await store.append({ stream: 's', type: 't', data: null })
      expect(await store.lastId()).toBe(1)
    })
  })
}

storeTests('memory', memoryBackend)
storeTests('jsonl', () => {
  try {
    unlinkSync(JSONL_PATH)
  } catch {}
  return jsonlBackend(JSONL_PATH)
})

// ── snapshot backends ────────────────────────────────────────────

describe('memorySnapshotBackend', () => {
  test('load returns null when empty', async () => {
    const b = memorySnapshotBackend()
    expect(await b.load('test')).toBeNull()
  })

  test('save and load round-trips', async () => {
    const b = memorySnapshotBackend<number>()
    await b.save('counter', { state: 42, lastEventId: 10, ts: '2026-01-01T00:00:00Z' })
    const snap = await b.load('counter')
    expect(snap?.state).toBe(42)
    expect(snap?.lastEventId).toBe(10)
  })
})

const SNAP_DIR = '/tmp/jean-test-es-snapshots'

describe('fileSnapshotBackend', () => {
  beforeEach(async () => {
    try {
      unlinkSync(`${SNAP_DIR}/test.snapshot.json`)
    } catch {}
  })

  test('load returns null when file missing', async () => {
    const b = fileSnapshotBackend(SNAP_DIR)
    expect(await b.load('missing')).toBeNull()
  })

  test('save and load round-trips', async () => {
    const b = fileSnapshotBackend<{ count: number }>(SNAP_DIR)
    await b.save('test', { state: { count: 7 }, lastEventId: 5, ts: '2026-01-01T00:00:00Z' })
    const snap = await b.load('test')
    expect(snap?.state).toEqual({ count: 7 })
    expect(snap?.lastEventId).toBe(5)
  })
})

// ── Append concurrency (task 011) ────────────────────────────────
//
// Found during task-001 rate verification: `event IDs are sequential` failed
// on a single fetch, meaning the LOG was out of order. Two distinct defects
// lived in append(), and these tests pin both. Each was verified to FAIL
// against the pre-fix code before the fix landed — a concurrency test that
// can't fail on the broken version is decoration.

const CONC_PATH = '/tmp/jean-test-es-concurrency.jsonl'

describe('createStore — concurrent appends (task 011)', () => {
  beforeEach(() => {
    try {
      unlinkSync(CONC_PATH)
    } catch {}
  })
  afterEach(() => {
    try {
      unlinkSync(CONC_PATH)
    } catch {}
  })

  test('ids issued in one tick are unique — the reservation is atomic', async () => {
    // PRE-FIX: 50 distinct ids collapsed to ONE (49 collisions). ensureId()
    // RETURNED the counter, so every caller that entered before the first one
    // resumed captured the same value and computed the same id.
    const store = createStore(jsonlBackend(CONC_PATH), PLAIN)
    await store.append({ stream: 's', type: 'warmup', data: {} }) // steady state, not first-call init

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.append({ stream: 's', type: 'burst', data: { i } })),
    )
    const ids = results.map((r) => r.id)
    expect(new Set(ids).size).toBe(50)
    // …and they are consecutive: reservation order with no gaps.
    expect(ids).toEqual(ids.map((_, i) => (ids[0] as number) + i))
  })

  test('a cold store handing out its first ids concurrently does not hand out the same one twice', async () => {
    // The init path had its own version of the race: two first-callers each
    // loaded lastId and each ASSIGNED it, the second clobbering the first's
    // reservation. Both got id 1.
    const store = createStore(jsonlBackend(CONC_PATH), PLAIN)
    const [a, b] = await Promise.all([
      store.append({ stream: 's', type: 'a', data: {} }),
      store.append({ stream: 's', type: 'b', data: {} }),
    ])
    expect(a?.id).not.toBe(b?.id)
    expect([a?.id, b?.id].sort()).toEqual([1, 2])
  })

  test('THE LOG STAYS ORDERED: concurrent appends reach the file in id order', async () => {
    // PRE-FIX: 240 concurrent sends produced 30 out-of-order pairs on a live
    // server, 27 via a WS burst. O_APPEND makes each line atomic and says
    // nothing about order between writers.
    const store = createStore(jsonlBackend(CONC_PATH), PLAIN)
    await Promise.all(Array.from({ length: 60 }, (_, i) => store.append({ stream: 's', type: 'e', data: { i } })))
    const onDisk = await createStore(jsonlBackend(CONC_PATH), PLAIN).read()
    const ids = onDisk.map((e) => e.id)
    expect(ids.length).toBe(60)
    for (let i = 1; i < ids.length; i++) {
      expect(ids[i] as number).toBeGreaterThan(ids[i - 1] as number)
    }
  })

  test('one failed write does not wedge every later append', async () => {
    // The chain swallows failures so a single bad write can't stall the queue
    // forever — but the caller whose write failed must still see its own error.
    let failNext = false
    const backend: StoreBackend = {
      async append(event) {
        if (failNext) {
          failNext = false
          throw new Error('disk full')
        }
        events.push(event)
      },
      async readAll() {
        return [...events]
      },
      async lastId() {
        return events.at(-1)?.id ?? 0
      },
    }
    const events: StoredEvent[] = []
    const store = createStore(backend, PLAIN)

    await store.append({ stream: 's', type: 'ok', data: {} })
    failNext = true
    await expect(store.append({ stream: 's', type: 'doomed', data: {} })).rejects.toThrow('disk full')
    // The queue keeps moving.
    const after = await store.append({ stream: 's', type: 'after', data: {} })
    expect(after.id).toBe(3) // the failed append still consumed its id — gaps beat reuse
    expect((await store.read()).map((e) => e.type)).toEqual(['ok', 'after'])
  })

  test('a FAILED id load does not poison the store — the next append retries', async () => {
    // Review finding (2026-07-27), found independently by two readers. The
    // shared init promise is assigned with `??=` and was never cleared on
    // rejection, so one failed `lastId()` — a transient FS error, an EMFILE
    // under load — handed that same rejected promise to every later append for
    // the rest of the process's life. The pre-fix code retried on the next call
    // because it kept no promise; this asserts that behaviour is back.
    let failNextLoad = true
    const events: StoredEvent[] = []
    const backend: StoreBackend = {
      async append(event) {
        events.push(event)
      },
      async readAll() {
        return [...events]
      },
      async lastId() {
        if (failNextLoad) {
          failNextLoad = false
          throw new Error('lastId unavailable')
        }
        return events.at(-1)?.id ?? 0
      },
    }
    const store = createStore(backend, PLAIN)

    // The caller that triggers the failed load must still SEE the failure…
    await expect(store.append({ stream: 's', type: 'first', data: {} })).rejects.toThrow('lastId unavailable')
    // …and the store must not be dead afterwards.
    const recovered = await store.append({ stream: 's', type: 'second', data: {} })
    expect(recovered.id).toBe(1)
    expect((await store.read()).map((e) => e.type)).toEqual(['second'])
  })

  test('an append QUEUED BEHIND an in-flight failure still lands, in order', async () => {
    // The existing failed-write test awaits the rejection before issuing the
    // next append, so it only proves recovery AFTER the failure is observed.
    // This one issues both in the same tick, so the second is already sitting
    // on the chain when the first rejects — the case where a non-swallowing
    // chain would wedge every later append.
    const events: StoredEvent[] = []
    const backend: StoreBackend = {
      async append(event) {
        if (event.type === 'doomed') throw new Error('disk full')
        events.push(event)
      },
      async readAll() {
        return [...events]
      },
      async lastId() {
        return events.at(-1)?.id ?? 0
      },
    }
    const store = createStore(backend, PLAIN)
    await store.append({ stream: 's', type: 'ok', data: {} })

    const doomed = store.append({ stream: 's', type: 'doomed', data: {} })
    const queued = store.append({ stream: 's', type: 'queued', data: {} })
    await expect(doomed).rejects.toThrow('disk full')
    expect((await queued).id).toBe(3)
    expect((await store.read()).map((e) => e.type)).toEqual(['ok', 'queued'])
  })
})

describe('jsonlBackend.lastId — recovery for logs written before task 011', () => {
  beforeEach(() => {
    try {
      unlinkSync(CONC_PATH)
    } catch {}
  })
  afterEach(() => {
    try {
      unlinkSync(CONC_PATH)
    } catch {}
  })

  test('RESTART REISSUE REGRESSION: an out-of-order tail must not make the next append reuse a live id', async () => {
    // The severe consequence, reproduced verbatim from the finding: a log of
    // ids 1,3,2 (max 3, LAST LINE 2). Reading the last line under-reads by one
    // and the next append returns id 3 — a collision inside history.jsonl, the
    // file this system never rewrites. Serialized writes stop NEW logs from
    // going out of order; this covers every log already written by the old code
    // (all eight production dojos carry inversions today).
    const line = (id: number) => JSON.stringify({ id, stream: 's', type: 't', ts: '', data: {} })
    writeFileSync(CONC_PATH, `${[line(1), line(3), line(2)].join('\n')}\n`)

    expect(await jsonlBackend(CONC_PATH).lastId()).toBe(3) // by value, not position
    const next = await createStore(jsonlBackend(CONC_PATH), PLAIN).append({
      stream: 's',
      type: 'after-restart',
      data: {},
    })
    expect(next.id).toBe(4)
  })

  test('a truncated final line does not reset the counter and start overwriting history', async () => {
    // A hard kill mid-write leaves a half line. Parsing it fails; returning 0
    // would restart ids from 1 and bury the existing log under duplicates.
    const line = (id: number) => JSON.stringify({ id, stream: 's', type: 't', ts: '', data: {} })
    writeFileSync(CONC_PATH, `${line(1)}\n${line(2)}\n{"id":3,"stream":"s"`)
    expect(await jsonlBackend(CONC_PATH).lastId()).toBe(2)
  })
})

// ── The format of the events ─────────────────────────────────────

describe('createStore with a format', () => {
  /** Made up: until format 5, a `note` was called `memo`, and its stream had zeros. */
  const FORMAT: EventFormat = {
    number: 5,
    upToDate: (e) => (e.format === undefined ? { ...e, type: 'note', stream: e.stream.replace('-0', '-') } : e),
  }
  const older: StoredEvent = { id: 1, stream: 'pad-07', type: 'memo', ts: '2026-01-01T00:00:00.000Z', data: 'first' }

  test('nobody can open a log without one', () => {
    expect(() => createStore(memoryBackend(), undefined as unknown as EventFormat)).toThrow()
  })

  test('every new event gets the number, in the answer and in the log', async () => {
    const backend = memoryBackend()
    const event = await createStore(backend, FORMAT).append({ stream: 'pad-7', type: 'note', data: 'x' })
    expect(event.format).toBe(5)
    expect((await backend.readAll()).map((e) => e.format)).toEqual([5])
  })

  test('older events are read in the current form, and stay in the log as they were', async () => {
    const backend = memoryBackend()
    await backend.append(older)
    const [event] = await createStore(backend, FORMAT).read()
    expect(event).toEqual({ ...older, type: 'note', stream: 'pad-7' })
    expect(await backend.readAll()).toEqual([older])
  })

  test('kinds and streams are filtered by their current names', async () => {
    const backend = memoryBackend()
    await backend.append(older)
    const store = createStore(backend, FORMAT)
    await store.append({ stream: 'pad-7', type: 'note', data: 'second' })
    const data = async (filter: { types?: string[]; stream?: string }) => (await store.read(filter)).map((e) => e.data)
    expect(await data({ types: ['note'] })).toEqual(['first', 'second'])
    expect(await data({ stream: 'pad-7' })).toEqual(['first', 'second'])
    expect(await data({ types: ['memo'] })).toEqual([])
    expect(await data({ stream: 'pad-07' })).toEqual([])
  })
})

// ── A line cut short ─────────────────────────────────────────────

describe('a last line that was cut short', () => {
  let dir: string
  let path: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jean-log-'))
    path = join(dir, 'log.jsonl')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const line = (id: number, data: string): string =>
    JSON.stringify({ id, stream: 's', type: 't', ts: '2026-01-01T00:00:00.000Z', data })
  const readIds = async (): Promise<number[]> => (await jsonlBackend(path).readAll()).map((e) => e.id)

  test('is left out by a reader, which changes nothing', async () => {
    const log = `${line(1, 'a')}\n${line(2, 'b')}\n{"id":3,"stre`
    writeFileSync(path, log)
    expect(await readIds()).toEqual([1, 2])
    expect(readFileSync(path, 'utf8')).toBe(log)
  })

  test('is removed by the one that writes, and the rest stays byte for byte', async () => {
    const whole = Buffer.from(`${line(1, 'a')}\n${line(2, 'Zoë')}\n`)
    // Cut in the middle of a letter, which takes two bytes.
    const cut = Buffer.from(line(3, 'é')).subarray(0, -3)
    writeFileSync(path, Buffer.concat([whole, cut]))
    expect(await jsonlBackend(path).removeCutLine()).toStartWith('{"id":3')
    expect(readFileSync(path).equals(whole)).toBe(true)
  })

  test('leaves room for the next event', async () => {
    writeFileSync(path, `${line(1, 'a')}\n{"id":2,"stre`)
    const log = jsonlBackend(path)
    await log.removeCutLine()
    await createStore(log, PLAIN).append({ stream: 's', type: 't', data: 'b' })
    expect(await readIds()).toEqual([1, 2])
  })

  test('a complete one that lacks only its line end stays, and the next event gets a line of its own', async () => {
    writeFileSync(path, `${line(1, 'a')}\n${line(2, 'b')}`)
    const log = jsonlBackend(path)
    expect(await log.removeCutLine()).toBeUndefined()
    await createStore(log, PLAIN).append({ stream: 's', type: 't', data: 'c' })
    expect(await readIds()).toEqual([1, 2, 3])
  })

  test('without one, nothing is touched', async () => {
    expect(await jsonlBackend(path).removeCutLine()).toBeUndefined() // no file yet
    const log = `${line(1, 'a')}\n`
    writeFileSync(path, log)
    expect(await jsonlBackend(path).removeCutLine()).toBeUndefined()
    expect(readFileSync(path, 'utf8')).toBe(log)
  })
})
