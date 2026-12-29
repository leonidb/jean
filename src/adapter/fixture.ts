/**
 * A server with a made-up dojo in a folder of its own, and callers that reach it as the
 * plugin does. Its clock can only be put forward, and nothing happens by itself:
 * `pass` is what the timers do.
 */

import { afterEach } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityLine } from '../domain/contracts/activity.ts'
import type { InboxAnswer, ToolName } from '../domain/contracts/commands.ts'
import type { FrameIn, FrameOut } from '../domain/contracts/http.ts'
import type { AgentName, KnownKind, StoredEvent } from '../domain/contracts/vocabulary.ts'
import { type AdapterHandle, createAdapterServer, type ServerOptions } from './server.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** What a caller got, the inbox line beside the body. */
export type Got = { status: number; body: Record<string, unknown>; inboxLine: string | null }
export type Session = {
  frames: FrameOut[]
  send: (frame: unknown) => void
  closed: Promise<void>
  close: () => Promise<void>
}
type Fields = Record<string, unknown>

const READS: Partial<Record<ToolName, string>> = {
  list_tasks: '/tasks',
  search: '/context/search',
  inbox: '/inbox',
}

/** Where a tool goes. */
export function addressOf(tool: ToolName, fields: Fields): { method: string; path: string; body?: unknown } {
  if (tool === 'infra') return { method: String(fields.method), path: String(fields.path), body: fields.body }
  if (tool === 'ack') return { method: 'POST', path: '/ack', body: fields }
  if (tool === 'memorize') return { method: 'POST', path: '/context/memorize', body: fields }
  const { taskId, ...others } = fields
  const [path, query] = tool === 'get_task' ? [`/tasks/${taskId}`, others] : [READS[tool], fields]
  if (path === undefined) return { method: 'POST', path: `/commands/${tool}`, body: fields }
  const search = new URLSearchParams(
    Object.entries(query).map(([name, value]): [string, string] => [name, String(value)]),
  )
  return { method: 'GET', path: search.size > 0 ? `${path}?${search}` : path }
}

const open: { stop: () => Promise<void> }[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const dojo of open.splice(0)) await dojo.stop()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

export async function openDojo(options: Omit<ServerOptions, 'dataDir'> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'jean-server-'))
  dirs.push(root)
  const dir = join(root, '.jean')
  mkdirSync(dir)
  writeFileSync(join(dir, 'jean.config.json'), '{}')
  let ahead = 0
  const said: string[] = []
  const sessions = new Set<Session>()
  const now = () => Date.now() + ahead
  const start = async (): Promise<AdapterHandle> => {
    const started = await createAdapterServer({
      ...options,
      dataDir: dir,
      ports: { now, log: (line) => said.push(line), ...options.ports },
    })
    // Where the plugin and `jean` find it.
    writeFileSync(join(dir, 'infra.port'), String(started.port))
    return started
  }
  let server = await start()

  const linesOf = <T>(file: string): T[] => {
    const path = join(dir, file)
    if (!existsSync(path)) return []
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
    return lines.map((line) => JSON.parse(line) as T)
  }

  async function request(
    method: string,
    path: string,
    call: { as?: AgentName; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Got> {
    const who: Record<string, string> =
      call.as === undefined ? {} : { 'x-jean-agent': encodeURIComponent(call.as), 'x-jean-version': '9.9.9' }
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...who, ...call.headers },
      ...(call.body !== undefined && {
        body: typeof call.body === 'string' ? call.body : JSON.stringify(call.body),
      }),
    })
    return { status: res.status, body: (await res.json()) as Fields, inboxLine: res.headers.get('x-jean-inbox') }
  }

  /** Resolves with the first frame, which says whether it was let in. */
  function enter(first: unknown): Promise<Session> {
    return new Promise((done) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`)
      const closed = new Promise<void>((gone) => ws.addEventListener('close', () => gone()))
      const session: Session = {
        frames: [],
        send: (frame) => ws.send(JSON.stringify(frame)),
        closed,
        close: () => {
          ws.close()
          sessions.delete(session)
          return closed
        },
      }
      sessions.add(session)
      ws.onopen = () => ws.send(typeof first === 'string' ? first : JSON.stringify(first))
      ws.onmessage = ({ data }) => {
        session.frames.push(JSON.parse(String(data)) as FrameOut)
        if (session.frames.length === 1) done(session)
      }
    })
  }

  async function stop(): Promise<void> {
    await Promise.all([...sessions].map((session) => session.close()))
    await server.stop()
    rmSync(join(dir, 'infra.port'), { force: true })
  }

  const dojo = {
    root,
    dir,
    said,
    now,
    server: () => server,
    request,
    enter,
    /** A session with its plugin, or a chat. */
    connect: (agent: AgentName, role: FrameIn['role'] = 'worker', more: Partial<FrameIn> = {}): Promise<Session> =>
      enter({ type: 'register', agent, role, version: '9.9.9', sessionId: `${agent}-1`, ...more }),
    /** A call of a tool, over the tool's address. */
    call(agent: AgentName, tool: ToolName, fields: Fields = {}): Promise<Got> {
      const { method, path, body } = addressOf(tool, fields)
      return request(method, path, { as: agent, body })
    },
    /** One that has to work, with its text. */
    async do(agent: AgentName, tool: ToolName, fields: Fields = {}): Promise<string> {
      const { status, body } = await dojo.call(agent, tool, fields)
      if (status !== 200) throw new Error(`${agent}, ${tool}: ${status} ${JSON.stringify(body)}`)
      return String(body.text)
    },
    /** Reads everything that waits for an agent and acknowledges it. */
    async read(agent: AgentName) {
      const got = await dojo.call(agent, 'inbox', { view: 'full' })
      const { messages } = got.body as unknown as Extract<InboxAnswer, { messages: unknown }>
      const pairs = messages.map(({ id, code }) => ({ id, code }))
      if (pairs.length > 0) await dojo.call(agent, 'ack', { messages: pairs })
      return messages
    },
    /** The clock goes on, and no timer runs meanwhile. */
    later(ms: number): void {
      ahead += ms
    },
    /** The clock goes on, minute by minute, and the timers run. */
    async pass(ms: number): Promise<void> {
      for (let passed = 0; passed < ms; passed += MINUTE) {
        dojo.later(MINUTE)
        await dojo.server().tick()
      }
    },
    events: (...kinds: KnownKind[]): StoredEvent[] =>
      linesOf<StoredEvent>('history.jsonl').filter(({ type }) => kinds.length === 0 || kinds.some((k) => k === type)),
    activity: () => linesOf<ActivityLine>('activity.jsonl'),
    async restart(): Promise<void> {
      await stop()
      server = await start()
    },
    stop,
  }
  open.push(dojo)
  return dojo
}

export type Dojo = Awaited<ReturnType<typeof openDojo>>

/** A frame arrives on its own time. */
export async function until<T>(get: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let tries = 0; tries < 1000; tries++) {
    const found = await get()
    if (found !== undefined) return found
    await Bun.sleep(5)
  }
  throw new Error('it never came')
}
