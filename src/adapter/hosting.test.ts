/** The bridge and other dojos: what goes out to them, what comes in, and what the
 *  launcher does in which order. The bridge has a made-up chat and the other dojo is a
 *  small server, both in the form that the real ones have. */

import { afterEach, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import type { Bridge, BridgeHost, BridgeOutbound } from '../infra/bridge.ts'
import type { JeanConfig } from '../infra/config.ts'
import { type Peer, peerReach } from '../infra/peers.ts'
import { type Dojo, openDojo, until } from './fixture.ts'
import { attachPeers, createHosting } from './hosting.ts'
import { createAdapterServer } from './server.ts'

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

describe('the bridge', () => {
  const HEALTH = {
    connected: true,
    lastPollAt: null,
    lastPollOkAt: null,
    consecutiveFailures: 0,
    lastInboundAt: null,
    lastInboundLagMs: null,
    maxInboundLagMs: null,
  }

  /** What `selectBridge` returns, with a made-up chat at the other end. */
  function fakeBridge(takesFiles: boolean) {
    const sent: BridgeOutbound[] = []
    let host: BridgeHost | undefined
    const bridge: Bridge = {
      kind: takesFiles ? 'telegram' : 'slack',
      target: 'chat',
      takesFiles,
      start: async (given) => {
        host = given
        given.register('chat', (message) => {
          sent.push(message)
          return true
        })
      },
      connected: () => true,
      health: () => HEALTH,
    }
    return { bridge, sent, host: () => host as BridgeHost }
  }

  async function opened(takesFiles = true) {
    let hosting: ReturnType<typeof createHosting> | undefined
    const dojo = await openDojo({
      ports: {
        bridgeStatus: () => hosting?.bridgeStatus() ?? { configured: false },
        bridgeTransport: (agent) => hosting?.transportFor(agent),
      },
    })
    const fake = fakeBridge(takesFiles)
    hosting = createHosting(dojo.server(), {} as JeanConfig, dojo.dir, () => {}, fake.bridge)
    await dojo.connect('sensei', 'sensei')
    return { dojo, hosting, ...fake }
  }

  test('brings the human’s messages in, with the time and the number they have in the chat', async () => {
    const { dojo, hosting, host } = await opened()
    await hosting.start()
    host().onInbound('chat', 'How far is it?', { sentAt: Date.parse('2026-03-02T08:00:00Z'), sourceId: '42' })
    await until(() => dojo.events('send')[0])
    expect(dojo.events('send')[0]?.data).toMatchObject({
      from: 'chat',
      agent: 'sensei',
      sentAt: '2026-03-02T08:00:00.000Z',
      sourceId: '42',
    })
    expect((await dojo.read('sensei'))[0]).toMatchObject({
      text: 'The human wrote, through chat. Answer there, with `send`.',
      quote: 'How far is it?',
    })
  })

  test('takes the answers out, with files if its chat can have them', async () => {
    const files = [resolve(import.meta.dir, 'hosting.ts')]
    const telegram = await opened()
    await telegram.hosting.start()
    expect(await telegram.dojo.do('sensei', 'send', { to: 'chat', text: 'Look.', files })).toBe('Sent to chat.')
    expect(telegram.sent).toEqual([{ from: 'sensei', text: 'Look.', attachments: files }])

    const slack = await opened(false)
    await slack.hosting.start()
    expect(await slack.dojo.call('sensei', 'send', { to: 'chat', text: 'Look.', files })).toMatchObject({
      status: 409,
      body: { refusal: 'takes-no-files' },
    })
    expect(slack.sent).toEqual([])
  })

  test('has its connection in /status and in its own row, and nobody else’s', async () => {
    const { dojo, hosting } = await opened()
    const read = async (path: string) => (await dojo.request('GET', path)).body
    expect(await read('/status')).toMatchObject({ bridge: { configured: true, kind: 'telegram' } })
    await dojo.connect('phone', 'user')
    await hosting.start()
    const { agents } = (await read('/agents')) as { agents: { name: string; transport?: unknown }[] }
    expect(agents.filter(({ transport }) => transport !== undefined)).toMatchObject([
      { name: 'chat', transport: { connected: true } },
    ])
  })
})

describe('another dojo', () => {
  /** A folder like another dojo's, with what its server answers to `POST /send`. */
  function neighbour(answer?: () => Response) {
    const path = mkdtempSync(resolve(tmpdir(), 'jean-neighbour-'))
    stops.push(() => rmSync(path, { recursive: true, force: true }))
    mkdirSync(resolve(path, '.jean'))
    const received: unknown[] = []
    if (answer) {
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          received.push(await req.json())
          return answer()
        },
      })
      stops.push(() => void server.stop(true))
      writeFileSync(resolve(path, '.jean', 'infra.port'), String(server.port))
    }
    const peer: Peer = { origin: { type: 'local-path', path }, description: 'It sells shoes.', addedAt: '2026-03-02' }
    return { peer, received, path }
  }

  async function opened(peers: Record<string, Peer>): Promise<Dojo> {
    const dojo = await openDojo({
      ports: {
        peerDescriptionOf: (name) => peers[name]?.description,
        peerReach: (name) => (peers[name] === undefined ? undefined : peerReach(peers[name])),
      },
    })
    attachPeers(dojo.server(), peers, () => {}, 'mine')
    await dojo.connect('sensei', 'sensei')
    await dojo.do('sensei', 'create_task', { title: 'Dark mode' })
    return dojo
  }

  test('gets a message without the task’s number, which is another task there', async () => {
    const { peer, received } = neighbour(() => Response.json({ text: 'Sent to the sensei.' }))
    const dojo = await opened({ shop: peer })
    expect(await dojo.do('sensei', 'send', { to: 'shop', text: 'Do you have boots?', taskId: 1 })).toBe('Sent to shop.')
    await until(() => received[0])
    expect(received).toEqual([{ from: 'mine', to: 'sensei', text: 'Do you have boots?' }])
    // Here it stands on the task.
    expect(dojo.events('send').at(-1)).toMatchObject({ stream: 'task-1', data: { agent: 'shop', delivered: true } })
  })

  test('that isn’t running gets nothing, and its row says so too', async () => {
    const { peer: running } = neighbour(() => Response.json({}))
    const stopped = neighbour()
    const broken = neighbour()
    writeFileSync(resolve(broken.path, '.jean', 'infra.port'), '')
    const dojo = await opened({ running, stopped: stopped.peer, broken: broken.peer })
    const { agents } = (await dojo.request('GET', '/agents')).body as {
      agents: { name: string; peer?: { reachable: boolean } }[]
    }
    for (const [name, isThere] of Object.entries({ running: true, stopped: false, broken: false })) {
      expect(agents.find((row) => row.name === name)?.peer?.reachable, name).toBe(isThere)
      const { status } = await dojo.call('sensei', 'send', { to: name, text: 'Hello.' })
      expect(status, name).toBe(isThere ? 200 : 409)
    }
    expect(agents.find(({ name }) => name === 'sensei')).not.toHaveProperty('peer')
  })

  test('that refuses a message after the answer: its reason reaches the sender', async () => {
    const reason = 'No agent called sensei has ever connected.'
    const { peer } = neighbour(() => Response.json({ error: reason }, { status: 409 }))
    const dojo = await opened({ shop: peer })
    await dojo.read('sensei')
    expect(await dojo.do('sensei', 'send', { to: 'shop', text: 'Hello.' })).toBe('Sent to shop.')
    await until(() => dojo.events('send')[1])
    expect(await dojo.read('sensei')).toMatchObject([{ text: `Your message to shop didn't arrive: ${reason}` }])
  })

  test('that writes is known by the description this dojo has of it', async () => {
    const { peer } = neighbour()
    const dojo = await opened({ shop: peer })
    await dojo.read('sensei')
    // Its tasks are its own, whatever it calls them.
    for (const taskId of ['001', 'T-7']) {
      const body = { from: 'shop', to: 'sensei', text: 'We have boots.', taskId }
      expect((await dojo.request('POST', '/send', { body })).status, taskId).toBe(200)
      const [message] = await dojo.read('sensei')
      expect(message).toMatchObject({ text: 'The dojo shop wrote.', quote: 'We have boots.' })
      expect(message).not.toHaveProperty('taskId')
    }
    expect(dojo.events('send').at(-1)?.data).toMatchObject({ peerDescription: 'It sells shoes.' })
  })
})

describe('the launcher’s ordering', () => {
  test('peers attach BEFORE the port file appears — the readiness signal must not outrun the truth', async () => {
    // The port file's appearance is what tells the CLI the dojo is up, so a
    // send arriving the instant after it must already find its peer session.
    // There is no behavioural handle on this — the gap is a race — so the
    // pin reads the launcher's own order. It catches a reordering, which is
    // the way this regresses; it cannot catch a peer attach that throws.
    const source = await Bun.file(resolve(import.meta.dir, 'server.ts')).text()
    const launcher = source.slice(source.indexOf('if (import.meta.main)'))
    const peersAt = launcher.indexOf('attachPeers(')
    const portFileAt = launcher.indexOf("'infra.port'")
    const bridgeAt = launcher.indexOf('createHosting(')
    expect(peersAt).toBeGreaterThan(-1)
    expect(portFileAt).toBeGreaterThan(peersAt)
    // And the BRIDGE after it, for the opposite reason: its start is a
    // network round trip, and a dojo must be discoverable while its chat
    // surface is still shaking hands.
    expect(bridgeAt).toBeGreaterThan(portFileAt)
  })

  test('READINESS DOES NOT WAIT ON A SPAWN — the property the pin above states one way (task 131)', async () => {
    // THE MIRROR NOBODY ASKED FOR. The walk above is named "the readiness
    // signal must not outrun the truth" and reads the launcher's source
    // order, because — its own comment — "there is no behavioural handle on
    // this; the gap is a race". True of the direction it pins. The opposite
    // direction, the truth outrunning the READINESS SIGNAL, has a handle,
    // and on 2026-08-24 it had an incident: `catchUpOnBoot` was awaited
    // inside `createAdapterServer`, so a seven-minute wiki consolidation held
    // up every runtime file, both attention clocks, the bridge, peer attach
    // and the registry upsert. The dojo was live and had no door — and its
    // errors pointed in a circle: `agent start` said "start infra first",
    // `infra start` said "already running".
    //
    // Stated as a PROPERTY rather than as line order, which is the thing
    // source indices cannot express: nothing between the bind and the
    // publication of readiness may wait on a process, a spawn, or a network
    // round trip.
    //
    // The handle is a spawn that never finishes. Under the old ordering this
    // hangs forever; under the ruling it returns at once.
    const dir = mkdtempSync(resolve(tmpdir(), 'jean-131-'))
    mkdirSync(resolve(dir, '.jean'), { recursive: true })
    const longAgo = new Date(Date.now() - 3 * 86_400_000).toISOString()
    // A cron that last fired three days ago is overdue by any reading, so the
    // catch-up has something to run.
    const history = [
      {
        id: 1,
        ts: longAgo,
        type: 'trigger-created',
        stream: 'triggers',
        data: { id: 'nightly', cron: '0 3 * * *', agent: 'librarian', prompt: 'run', actor: 'init', kind: 'headless' },
      },
      {
        id: 2,
        ts: longAgo,
        type: 'trigger-fired',
        stream: 'triggers',
        data: { triggerId: 'nightly', agent: 'librarian', prompt: 'run', kind: 'headless' },
      },
    ]
    writeFileSync(resolve(dir, '.jean', 'history.jsonl'), `${history.map((e) => JSON.stringify(e)).join('\n')}\n`)

    let spawned = false
    const server = await Promise.race([
      createAdapterServer({
        dataDir: resolve(dir, '.jean'),
        ports: {
          // NEVER RESOLVES. A real consolidation is minutes; this is the same
          // shape with the clock taken out.
          runHeadless: () => {
            spawned = true
            return new Promise<void>(() => {})
          },
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('createAdapterServer waited on the catch-up')), 4_000),
      ),
    ])

    // IT RETURNED — and the catch-up really did start. Without that second
    // assertion this passes on a boot that found nothing overdue, which is
    // the vacuity that makes a "nothing bad happened" walk worthless.
    expect(server.port).toBeGreaterThan(0)
    for (let i = 0; i < 100 && !spawned; i++) await Bun.sleep(20)
    expect(spawned, 'the catch-up never ran, so this proved nothing').toBe(true)

    // AND STOP IS NOT HOSTAGE EITHER — the same problem at the other end of
    // the lifecycle, and half the reported one. Ruled: kill it.
    await Promise.race([
      server.stop(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('stop waited on the run')), 4_000)),
    ])
    rmSync(dir, { recursive: true, force: true })
  }, 20_000)

  test('STOP KILLS THE BACKLOG — the other half of the ruling, which nothing held (task 131)', async () => {
    // THE WALK ABOVE PASSES WITHOUT ANY ABORT AT ALL, and that is why this
    // one exists. Its "stop is not hostage either" half asserts that `stop()`
    // RETURNS — and `stop()` returns promptly whether or not it kills
    // anything, because nothing awaits the run any more. Measured on the
    // commit that introduced the abort: removing `catchUp.abort()` from
    // `Scheduler.stop`, removing the loop's `signal.aborted` check, and
    // removing the guard before `record` each left the adapter suite at
    // 156 pass / 0 fail. The ruling is "fire-and-forget on start, KILL on
    // stop"; only the first half was held.
    //
    // The observable that cannot pass vacuously: the catch-up is SEQUENTIAL,
    // so with two overdue triggers a kill during the first must mean the
    // second never runs. A stop that merely returns leaves the loop walking.
    const dir = mkdtempSync(resolve(tmpdir(), 'jean-131-kill-'))
    mkdirSync(resolve(dir, '.jean'), { recursive: true })
    const longAgo = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const cron = (id: string) => [
      {
        id: 0,
        ts: longAgo,
        type: 'trigger-created',
        stream: 'triggers',
        data: { id, cron: '0 3 * * *', agent: 'librarian', prompt: 'run', actor: 'init', kind: 'headless' },
      },
      {
        id: 0,
        ts: longAgo,
        type: 'trigger-fired',
        stream: 'triggers',
        data: { triggerId: id, agent: 'librarian', prompt: 'run', kind: 'headless' },
      },
    ]
    const history = [...cron('nightly-a'), ...cron('nightly-b')].map((e, i) => ({ ...e, id: i + 1 }))
    writeFileSync(resolve(dir, '.jean', 'history.jsonl'), `${history.map((e) => JSON.stringify(e)).join('\n')}\n`)

    const started: string[] = []
    let running: AbortSignal | undefined
    let releaseFirst: (() => void) | undefined
    const server = await createAdapterServer({
      dataDir: resolve(dir, '.jean'),
      ports: {
        // The first run hangs until this walk lets it go; the second must
        // never be reached at all.
        runHeadless: (trigger, _config, _record, signal) => {
          started.push(trigger.id)
          running = signal
          return new Promise<void>((done) => {
            releaseFirst = done
          })
        },
      },
    })

    for (let i = 0; i < 100 && started.length === 0; i++) await Bun.sleep(20)
    expect(started.length, 'the catch-up never started, so this would prove nothing').toBe(1)

    await server.stop()
    expect(running?.aborted, 'the run that is going on never heard of the stop').toBe(true)
    releaseFirst?.()
    // Generous, and one-directional: the failure this catches is the loop
    // CONTINUING, and continuing takes no longer than not continuing.
    await Bun.sleep(300)

    expect(started, 'the killed backlog went on to the next overdue trigger').toEqual(['nightly-a'])
    rmSync(dir, { recursive: true, force: true })
  }, 20_000)

  test('THE PORT FORWARDS THE KILL SWITCH TO THE SPAWNER — a wiring law, and it was absent (task 131)', async () => {
    // THE HOP THAT WAS NEVER WRITTEN, and the walk that would have caught it.
    // `opts.signal` is the ONLY channel into `proc.kill()` for a caller, so a
    // port that drops it makes the whole abort chain inert: `stop()` aborts,
    // the walk stops its bookkeeping, and the subprocess keeps writing to
    // `.jean/.consolidator` after the port is freed and the next
    // `jean infra start` has succeeded.
    //
    // WHY THIS SHAPE. The alternatives considered were making `signal`
    // required — eight test call sites forced to write `signal: undefined` —
    // or reading `hosting.ts`'s source, which couples a test to formatting.
    // Neither was needed: this is a wiring law, which is what adapter tests
    // are for, and it reads no source, inspects no formatting, and is
    // red-without/green-with by construction.
    const seen: { signal?: AbortSignal }[] = []
    mock.module('../infra/librarian.ts', () => ({
      spawnHeadless: async (opts: { signal?: AbortSignal }) => {
        seen.push(opts)
        return { exitCode: 0, durationMs: 1, timedOut: false, stdout: '', stderr: '' }
      },
    }))
    const { headlessPorts: freshPorts } = await import('./hosting.ts')

    const dir = mkdtempSync(resolve(tmpdir(), 'jean-131-hop-'))
    const controller = new AbortController()
    const ports = freshPorts({
      dataDir: resolve(dir, '.jean'),
      now: () => Date.now(),
      log: () => {},
      record: async () => undefined,
      recordConsolidated: async () => undefined,
    })
    await ports.spawn({
      role: 'librarian',
      prompt: 'unused',
      streamSinkPath: 'sink.jsonl',
      timeoutMs: 30_000,
      signal: controller.signal,
    })
    expect(seen.length, 'the port never reached the spawner').toBe(1)
    expect(seen[0]?.signal, 'the port dropped the kill switch on the floor').toBe(controller.signal)
    rmSync(dir, { recursive: true, force: true })
  }, 20_000)

  test('the peer registry is read ONCE — enrichment and delivery cannot disagree', async () => {
    // `jean peer add` requires a stop and start; the registry is static
    // until then. A per-send re-read let the enrichment see a peer that
    // outbound routing had no session for (codex pass).
    const source = await Bun.file(resolve(import.meta.dir, 'server.ts')).text()
    const launcher = source.slice(source.indexOf('if (import.meta.main)'))
    expect(launcher.match(/loadPeers\(/g)?.length).toBe(1)
  })
})
