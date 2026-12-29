/**
 * The server: the log, the sessions, the timers and the processes around the core
 * (`contracts/core.ts`, WHAT THE SHELL DOES). It decides nothing.
 *
 * ONE THING AT A TIME: a call, a session that comes or goes, a pass of a timer. Each has
 * its turn, from the first look at the state until its events are in the log and it is
 * answered. So nobody decides by a state that is about to change, and what an agent gets
 * is always made from one state.
 */

import { type FSWatcher, mkdirSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import pkg from '../../package.json' with { type: 'json' }
import { agents } from '../domain/agents/index.ts'
import type { AnsweredLine } from '../domain/contracts/activity.ts'
import type { Call, CoreState, Done, NewEvent } from '../domain/contracts/core.ts'
import type { HeadlessConfig, HeadlessTriggerFacts } from '../domain/contracts/headless.ts'
import type { FrameOut } from '../domain/contracts/http.ts'
import type { SendCommand } from '../domain/contracts/routing.ts'
import type { Trigger } from '../domain/contracts/triggers.ts'
import {
  type AgentName,
  type AgentRole,
  PLAYBOOKS_STREAM,
  type StoredEvent,
  SYSTEM_STREAM,
  type Time,
  TRIGGERS_STREAM,
} from '../domain/contracts/vocabulary.ts'
import { core } from '../domain/core/index.ts'
import { eventFormat, events as logEvents } from '../domain/events/index.ts'
import { headless } from '../domain/headless/index.ts'
import { playbooks } from '../domain/playbooks/index.ts'
import { triggers } from '../domain/triggers/index.ts'
import { createStore, jsonlBackend, memoryBackend } from '../es/index.ts'
import { resolveConfig } from '../infra/config.ts'
import { identityFromConfig, loadPeers, peerReach } from '../infra/peers.ts'
import { upsertDojo } from '../infra/registry.ts'
import { INFRA_IDENTITY, isOwnInfra, probeInfra, readRuntimeFiles } from '../probe.ts'
import { openActivity } from './activity.ts'
import { addresses, type Facts } from './addresses.ts'
import { consolidatedThrough, wikiDocs } from './corpus.ts'
import { runHeadless } from './headless.ts'
import { attachPeers, createHosting, type Hosting, headlessPorts } from './hosting.ts'
import { type Asked, answer, bodyOf, failed, plainFieldsOf, readRequest, statusOf } from './http.ts'
import { scanPlaybooks } from './playbook-files.ts'
import { createScheduler, type Scheduler } from './schedule.ts'
import { ONLY_REGISTER, placeFor, readRegister, type Session } from './sessions.ts'
import type { Reply, Shell } from './shell.ts'
import { triggerAddresses } from './triggers.ts'
import { type AttentionConfig, attentionConfig, headlessConfig } from './waits.ts'

type Record_ = (type: string, stream: string, data: unknown) => Promise<StoredEvent>

export type AdapterPorts = Omit<Facts, 'identity'> & {
  now: () => number
  log: (line: string) => void
  /** Runs a fired headless trigger. `signal`: the server stops. */
  runHeadless: (
    trigger: HeadlessTriggerFacts,
    config: HeadlessConfig,
    record: Record_,
    signal?: AbortSignal,
  ) => Promise<void>
}

export type ServerOptions = {
  port?: number
  /** Only this machine without it: whoever reaches the server can say to be anyone. */
  hostname?: string
  /** Without it the log is in memory, for tests. */
  dataDir?: string
  attention?: Partial<AttentionConfig>
  /** Without it nothing happens by itself, only with `tick`. */
  startTimers?: boolean
  headless?: Partial<HeadlessConfig>
  ports?: Partial<AdapterPorts>
}

/** A session without a socket: the bridge, or another dojo. */
export type Surface = {
  name: AgentName
  role: AgentRole
  sessionId?: string
  takesFiles?: boolean
  deliver: (frame: FrameOut) => boolean
}

export type AdapterHandle = {
  port: number
  hostname: string
  /** Lets go of the timers, finishes what has its turn, and closes the connections. */
  stop: () => Promise<void>
  /** Throws if it can't have the name or the seat. What it returns ends the session. */
  attachSurface: (surface: Surface) => () => void
  /** The human wrote, through the bridge. */
  postInbound: (from: AgentName, text: string, meta?: { sentAt?: Time; sourceId?: string }) => Promise<void>
  /** What the timers do. Returns when its events and lines are written. */
  tick: () => Promise<void>
  recordEvent: Record_
  /** A message from Jean itself. */
  notify: (to: AgentName, text: string) => Promise<void>
}

/** A hostname has to be given: without one Bun listens to the whole network, and says
 *  "localhost". */
const LOOPBACK = '127.0.0.1'

/** What came of a call, for the activity file. */
type Made = { wrote: number[]; at?: number } & Pick<Done, 'ids' | 'untold'>
type SocketData = { session?: Session }

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** Refused with a sentence, not with a stack. */
class InfraStartError extends Error {}

export async function createAdapterServer(options: ServerOptions = {}): Promise<AdapterHandle> {
  const { dataDir } = options
  const ports: AdapterPorts = {
    now: Date.now,
    log: () => {},
    peerDescriptionOf: () => undefined,
    peerReach: () => undefined,
    bridgeStatus: () => ({ configured: false }),
    bridgeTransport: () => undefined,
    runHeadless: async () => {},
    ...options.ports,
  }
  const say = (text: string) => ports.log(`[jean:new] ${text}\n`)
  const attention = attentionConfig(options.attention)
  const headlessBounds = headlessConfig(options.headless)
  const valid = headless.validateConfig(headlessBounds)
  if (!valid.ok) throw new Error(`The config for headless runs is invalid: ${valid.refusal.field}.`)

  // ── The log and the state ──────────────────────────────────────

  let state: CoreState = core.initial(attention, ports.now())
  const logFile = dataDir === undefined ? undefined : jsonlBackend(join(dataDir, 'history.jsonl'))
  const store = createStore(logFile ?? memoryBackend(), eventFormat)
  const past = await store.read()
  const newer = logEvents.newerFormat(past)
  if (newer !== undefined) {
    throw new InfraStartError(
      `This dojo's log was written by a newer Jean: its events have format ${newer}, and this version knows up to ${eventFormat.number}. Update Jean, then start again.`,
    )
  }
  const cutLine = await logFile?.removeCutLine()
  if (cutLine !== undefined) say(`removed an unfinished last line from the log: ${cutLine}`)
  for (const event of past) state = core.fold(state, event)

  const activity = dataDir === undefined ? undefined : openActivity(join(dataDir, 'activity.jsonl'), say)
  /** With `now`, the moment that its text was made for. */
  const madeAt = (now = ports.now()) => ({ time: new Date(now).toISOString(), after: core.after(state) })

  let stopping: Promise<void> | undefined
  let lastTurn: Promise<unknown> = Promise.resolve()

  function inTurn<T>(job: () => T | Promise<T>): Promise<T> {
    if (stopping) return Promise.reject(new Error('the server is stopping'))
    const turn = lastTurn.then(job)
    lastTurn = turn.catch(() => {})
    return turn
  }

  /** Only for whoever has the turn. */
  async function append(event: { type: string; stream: string; data: unknown }): Promise<StoredEvent> {
    let stored: StoredEvent
    try {
      stored = await store.append(event)
    } catch (error) {
      // On a full disk half a line can be there, and the next event would land on it.
      await logFile?.removeCutLine().catch(() => {})
      throw error
    }
    state = core.fold(state, stored)
    if (stored.stream === TRIGGERS_STREAM) scheduler.sync()
    return stored
  }

  async function write(events: readonly NewEvent[]): Promise<void> {
    for (const event of events) await append(event)
  }

  // ── The sessions ───────────────────────────────────────────────

  const sessions = new Map<AgentName, Session>()

  function deliver(to: AgentName, frame: FrameOut): boolean {
    try {
      return sessions.get(to)?.deliver(frame) ?? false
    } catch (error) {
      say(`${to} couldn't be reached: ${String(error)}`)
      return false
    }
  }

  const handOver = ({ to, from, text, taskId, attachments: files }: SendCommand): boolean =>
    deliver(to, { type: 'deliver', from, text, ...(taskId !== undefined && { taskId }), ...(files && { files }) })

  function announce(): void {
    const { next, announcements } = core.announce(state, ports.now())
    state = next
    for (const announcement of announcements) {
      const { to, ids, text } = announcement
      const accepted = deliver(to, { type: 'deliver', from: 'infra', text })
      state = core.announced(state, announcement, accepted)
      if (accepted) activity?.write({ kind: 'announced', ...madeAt(), agent: to, ids })
    }
  }

  /** Its events are still to be written. Or why it can't come in. */
  function open(session: Session): readonly NewEvent[] | string {
    const place = placeFor(session, sessions)
    if (place.kind === 'refused') return place.why
    const before = sessions.get(session.name)
    // First, so that the old one doesn't count as gone when it closes.
    sessions.set(session.name, session)
    before?.close()
    const { next, events } = core.connect(state, session, place.kind, ports.now())
    state = next
    return events
  }

  const leave = (session: Session): Promise<void> =>
    inTurn(async () => {
      if (sessions.get(session.name) !== session) return
      sessions.delete(session.name)
      const { next, events } = core.disconnect(state, session.name)
      state = next
      await write(events)
      announce()
    }).catch((error) => {
      if (!stopping) say(`that ${session.name} left isn't in the log: ${String(error)}`)
    })

  async function sendAs(cmd: SendCommand): Promise<void> {
    await inTurn(async () => {
      const sent = core.send(state, cmd)
      await write(('handOver' in sent ? sent.tried(handOver(sent.handOver)) : sent).events)
      announce()
    })
  }

  // ── The calls ──────────────────────────────────────────────────

  const isAgent = (name: AgentName): boolean => agents.isDojoAgent(core.partsOf(state).agents, name)

  function wiki() {
    try {
      return dataDir === undefined ? [] : wikiDocs(join(dataDir, 'context'))
    } catch (error) {
      say(`the wiki can't be read: ${String(error)}`)
      return undefined
    }
  }

  const facts: Facts = {
    ...ports,
    identity: () => ({ name: INFRA_IDENTITY, dataDir: dataDir ?? '', pid: process.pid, port: server.port ?? 0 }),
  }

  function shellFor(made: Made): Shell {
    async function writeFor(events: readonly NewEvent[]): Promise<void> {
      for (const event of events) made.wrote.push((await append(event)).id)
    }

    return {
      parts: () => core.partsOf(state),
      sessions,
      isAgent,
      readLog: (opts) => store.read(opts),
      write: writeFor,
      startRun,

      async runTool(call: Call, writer) {
        const isSearch = call.tool === 'search'
        const outside = {
          isFile,
          takesFiles: (name: AgentName) => sessions.get(name)?.takesFiles === true,
          ...((isSearch || call.tool === 'get_task') && { log: await store.read() }),
          ...(isSearch && { wiki: wiki(), consolidatedThrough: await consolidatedThrough(dataDir ?? '') }),
          ...writer,
        }
        made.at = ports.now()
        const result = core.run(state, call, { ...outside, now: made.at })
        const { events, answer, ids, untold } = 'handOver' in result ? result.tried(handOver(result.handOver)) : result
        await writeFor(events)
        Object.assign(made, { ids, untold })
        return answer
      },
    }
  }

  /** The answer, its inbox line and its line in the file, made at one moment. */
  function finish(asked: Asked, reply: Reply, { wrote, at, ids, untold }: Made): Response {
    const { caller, method, target } = asked
    const status = statusOf(reply)
    const headers = new Headers({ 'content-type': 'application/json' })
    if (caller !== undefined && isAgent(caller)) {
      const { next, inboxLine } = core.answered(state, caller, ids)
      state = next
      if (inboxLine !== undefined) headers.set('x-jean-inbox', inboxLine)
      const line: AnsweredLine = {
        kind: 'answered',
        ...madeAt(wrote.length > 0 ? undefined : at),
        agent: caller,
        call: `${method} ${target}`,
        result: status,
        ...(wrote.length > 0 ? { wrote } : { fields: plainFieldsOf(asked) }),
        ...(!reply.ok && { error: reply.text }),
        ids,
        untold,
      }
      activity?.write(line)
    }
    announce()
    return new Response(JSON.stringify(bodyOf(reply)), { status, headers })
  }

  async function handle(req: Request): Promise<Response> {
    const asked = await readRequest(req)
    return inTurn(async () => {
      const { caller } = asked
      if (caller !== undefined && isAgent(caller)) state = core.called(state, caller, ports.now())
      const session = caller === undefined ? undefined : sessions.get(caller)
      if (session) session.calledAt = ports.now()
      const made: Made = { wrote: [] }
      const shell = shellFor(made)
      let reply: Reply
      try {
        reply = await answer(asked, { ...addresses(shell, facts), ...triggerAddresses(shell) }, shell)
      } catch (error) {
        say(`${asked.method} ${asked.path} failed: ${String(error)}`)
        reply = failed(error)
      }
      return finish(asked, reply, made)
    })
  }

  // ── What happens by itself ─────────────────────────────────────

  let lastPassAt: number | undefined

  /** Timers stand still while the computer sleeps. Without this line, whoever looks for
   *  the reason of a gap finds only connections that failed. */
  function noteSleep(now: number): void {
    const gap = lastPassAt === undefined ? 0 : now - lastPassAt
    lastPassAt = now
    if (gap <= 2 * attention.superviseTickMs) return
    say(`clock jumped ${Math.round(gap / 1000)}s: the computer was probably asleep`)
  }

  const pass = (job: () => void | Promise<void>): Promise<void> =>
    inTurn(job).catch((error) => {
      if (!stopping) say(`a pass of the timers failed, the next one makes up for it: ${String(error)}`)
    })

  const tick = (): Promise<void> =>
    pass(async () => {
      const now = ports.now()
      noteSleep(now)
      await write(core.supervise(state, now))
      announce()
    })

  /** Skips a pass while the last one isn't done. */
  function every(ms: number, go: () => Promise<void>): ReturnType<typeof setInterval> {
    let isBusy = false
    return setInterval(async () => {
      if (isBusy) return
      isBusy = true
      await go()
      isBusy = false
    }, ms)
  }

  async function recordEvent(type: string, stream: string, data: unknown): Promise<StoredEvent> {
    return inTurn(async () => {
      const event = await append({ type, stream, data })
      announce()
      return event
    })
  }

  async function startRun(trigger: Trigger, signal?: AbortSignal): Promise<void> {
    const { id, kind, agent, prompt, model, retries } = trigger
    if (kind !== 'headless') return
    try {
      await ports.runHeadless({ id, kind, agent, prompt, model, retries }, headlessBounds, recordEvent, signal)
    } catch (error) {
      say(`the headless run of ${id} failed: ${String(error)}`)
    }
  }

  const scheduler: Scheduler = createScheduler({
    now: ports.now,
    log: ports.log,
    triggersState: () => core.partsOf(state).triggers,
    async fire(trigger, { awaitRun = false, signal } = {}) {
      try {
        await recordEvent('trigger-fired', TRIGGERS_STREAM, triggers.fireData(trigger))
      } catch (error) {
        say(`trigger ${trigger.id} couldn't be fired: ${String(error)}`)
        return
      }
      const run = startRun(trigger, signal)
      if (awaitRun) await run
    },
  })

  const playbooksDir = dataDir === undefined ? undefined : join(dataDir, 'playbooks')
  let playbooksWatcher: FSWatcher | undefined
  let playbooksChanged: ReturnType<typeof setTimeout> | undefined

  /** The files are what counts, the log has what changed in them. */
  async function readPlaybooks(dir: string): Promise<void> {
    await inTurn(async () => {
      const files = await scanPlaybooks(dir)
      for (const change of playbooks.decideReconcile(core.partsOf(state).playbooks, files)) {
        await write([{ ...change, stream: PLAYBOOKS_STREAM }])
        say(`${change.type.replace('-', ' ')}: ${change.data.id}`)
      }
    }).catch((error) => {
      if (!stopping) say(`the playbooks can't be read, so nothing about them has changed: ${String(error)}`)
    })
  }

  function watchPlaybooks(dir: string): void {
    const changed = () => {
      clearTimeout(playbooksChanged)
      playbooksChanged = setTimeout(() => void readPlaybooks(dir), 200)
    }
    try {
      mkdirSync(dir, { recursive: true })
      playbooksWatcher = watch(dir, changed)
      // A Mac doesn't always tell what changes in the first moments.
      changed()
    } catch (error) {
      say(`changes to the playbooks show only after a restart: ${String(error)}`)
    }
  }

  // ── The door ───────────────────────────────────────────────────

  function refuse(ws: Bun.ServerWebSocket<SocketData>, message: string): void {
    ws.send(JSON.stringify({ type: 'error', message } satisfies FrameOut))
    ws.close()
  }

  async function register(ws: Bun.ServerWebSocket<SocketData>, frame: Record<string, unknown>): Promise<void> {
    // It left while it waited for its turn, and would keep its place for good.
    if (ws.readyState !== WebSocket.OPEN) return
    // Here, since a second frame can come before the first has had its turn.
    if (ws.data.session) return refuse(ws, ONLY_REGISTER)
    const who = readRegister(frame)
    if (typeof who === 'string') return refuse(ws, who)
    const session: Session = {
      ...who,
      // 0: Bun has dropped it.
      deliver: (out) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(out)) !== 0,
      close: () => ws.close(),
    }
    const events = open(session)
    if (typeof events === 'string') return refuse(ws, events)
    ws.data.session = session
    await write(events)
    session.deliver({ type: 'registered', agent: session.name })
    announce()
  }

  function readFrame(raw: string | Buffer): Record<string, unknown> {
    try {
      return Object(JSON.parse(String(raw)))
    } catch {
      return {}
    }
  }

  const server = Bun.serve<SocketData>({
    hostname: options.hostname ?? LOOPBACK,
    port: options.port ?? 0,
    async fetch(req, srv) {
      if (new URL(req.url).pathname === '/ws' && srv.upgrade(req, { data: {} })) return
      try {
        return await handle(req)
      } catch (error) {
        const reply = failed(error)
        return Response.json(bodyOf(reply), { status: statusOf(reply) })
      }
    },
    websocket: {
      message(ws, raw) {
        const frame = readFrame(raw)
        if (frame.type !== 'register') return refuse(ws, ONLY_REGISTER)
        // Not in the log means not connected: it comes again by itself.
        inTurn(() => register(ws, frame)).catch((error) => {
          say(`${String(frame.agent)} couldn't be let in: ${String(error)}`)
          ws.close()
        })
      },
      close(ws) {
        if (ws.data.session) void leave(ws.data.session)
      },
    },
  })
  activity?.write({ kind: 'started', ...madeAt(), version: pkg.version })

  let timers: ReturnType<typeof setInterval>[] = []

  async function stop(): Promise<void> {
    for (const timer of timers) clearInterval(timer)
    scheduler.stop()
    playbooksWatcher?.close()
    clearTimeout(playbooksChanged)
    await lastTurn
    server.stop(true)
    await activity?.finish()
  }

  if (playbooksDir !== undefined) {
    await readPlaybooks(playbooksDir)
    watchPlaybooks(playbooksDir)
  }
  // Nobody waits for what was missed: a run can take half an hour, and until this
  // function returns, nobody finds the server.
  void scheduler.catchUpOnBoot().catch((error) => say(`what was missed couldn't be made up for: ${String(error)}`))
  scheduler.sync()
  if (options.startTimers) {
    timers = [every(attention.notifyTickMs, () => pass(announce)), every(attention.superviseTickMs, tick)]
  }
  say(`listening on ${server.hostname}:${server.port}`)

  return {
    port: server.port ?? 0,
    hostname: server.hostname ?? LOOPBACK,

    stop() {
      stopping ??= stop()
      return stopping
    },

    attachSurface({ takesFiles = false, ...surface }) {
      const session: Session = { ...surface, takesFiles, close: () => {} }
      const events = open(session)
      if (typeof events === 'string') throw new Error(events)
      inTurn(async () => {
        await write(events)
        announce()
      }).catch((error) => say(`that ${session.name} connected isn't in the log: ${String(error)}`))
      return () => void leave(session)
    },

    async postInbound(from, text, meta) {
      const to = agents.orchestratorOf(core.partsOf(state).agents)
      if (to === undefined) {
        deliver(from, { type: 'deliver', from: 'infra', text: 'No sensei has ever connected, so nobody got this.' })
        return
      }
      await sendAs({ from, to, text, ...meta })
    },

    async tick() {
      await tick()
      await activity?.finish()
    },

    recordEvent,
    notify: (to, text) => sendAs({ from: 'infra', to, text }),
  }
}

// ── The launcher, which `jean infra start` runs ──────────────────

function removeRuntimeFiles(dataDir: string): void {
  for (const name of ['infra.port', 'infra.pid']) {
    try {
      unlinkSync(resolve(dataDir, name))
    } catch {
      // It isn't there.
    }
  }
}

/** One server for one dojo. Whether the port is free shows when the server takes it. */
async function refuseSecond(dataDir: string, port: number, log: (line: string) => void): Promise<void> {
  const live = await probeInfra(port)
  if (live?.name === INFRA_IDENTITY) {
    throw new InfraStartError(
      isOwnInfra(live, dataDir)
        ? `Infrastructure already running for this dojo (pid ${live.pid}, port ${port}). Use "jean infra stop" first.`
        : `Port ${port} is held by another dojo's infra (${live.dataDir}). Set a different \`port\` in jean.config.json.`,
    )
  }
  const { pid } = readRuntimeFiles(dataDir)
  if (pid === null) return
  log(`[jean:new] cleaning up stale pid/port files (pid ${pid})\n`)
  removeRuntimeFiles(dataDir)
}

if (import.meta.main) {
  try {
    const dataDir = resolve(process.env.JEAN_DATA_DIR ?? '.')
    const log = (line: string) => void process.stderr.write(line)
    // With the environment, which counts before the file.
    const config = resolveConfig(dataDir)
    const port = config.port ?? 8700
    await refuseSecond(dataDir, port, log)

    let hosting: Hosting | undefined
    // Read once: another dojo counts from the next start on, for what comes in and goes out.
    const { peers } = loadPeers(dataDir)
    const infra = await createAdapterServer({
      dataDir,
      port,
      hostname: config.bind,
      startTimers: true,
      ports: {
        log,
        bridgeStatus: () => hosting?.bridgeStatus() ?? { configured: false },
        bridgeTransport: (agent) => hosting?.transportFor(agent),
        peerDescriptionOf: (name) => peers[name]?.description,
        peerReach: (name) => (peers[name] === undefined ? undefined : peerReach(peers[name])),
        runHeadless: (trigger, bounds, record, signal) =>
          runHeadless(
            trigger,
            bounds,
            headlessPorts({
              dataDir,
              now: Date.now,
              log,
              record: (data) => record('headless-completed', TRIGGERS_STREAM, data),
              recordConsolidated: (data) => record('wiki-consolidated', SYSTEM_STREAM, data),
            }),
            signal,
          ),
      },
    }).catch((error) => {
      if (error?.code !== 'EADDRINUSE') throw error
      throw new InfraStartError(`Port ${port} is in use by something that is not a jean infra.`)
    })

    // The command line, the agents and other dojos all call 127.0.0.1.
    if ((await probeInfra(infra.port)) === null) {
      log(
        `[jean:new] WARNING: bound ${infra.hostname}:${infra.port}, which does not answer on 127.0.0.1, where this dojo's own CLI, agents and peers call it. Use the default (loopback) or "0.0.0.0".\n`,
      )
    }

    // Not before this server has the port: a second start that is refused would remove the
    // files of the one that runs.
    process.on('exit', () => {
      // The next server's, if that one is already up.
      if (readRuntimeFiles(dataDir).pid === process.pid) removeRuntimeFiles(dataDir)
    })
    const leave = () => void infra.stop().finally(() => process.exit(0))
    process.on('SIGINT', leave)
    process.on('SIGTERM', leave)

    // The port file says that the dojo is up, so the other dojos come before it. The bridge
    // comes after it: it may take long to connect.
    attachPeers(infra, peers, log, identityFromConfig(dataDir))
    writeFileSync(resolve(dataDir, 'infra.port'), String(infra.port))
    writeFileSync(resolve(dataDir, 'infra.pid'), String(process.pid))
    try {
      upsertDojo({ path: resolve(dataDir, '..'), port: infra.port, identity: config.identity })
    } catch (error) {
      log(`[jean:new] this dojo isn't in the list of dojos: ${String(error)}\n`)
    }
    hosting = createHosting(infra, config, dataDir, log)
    hosting.start().catch((error) => log(`[jean:new] bridge failed to start: ${String(error)}\n`))
  } catch (error) {
    if (!(error instanceof InfraStartError)) throw error
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  }
}
