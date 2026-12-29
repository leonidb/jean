#!/usr/bin/env bun

/** The plugin: what an agent's session has of Jean (`contracts/http.ts`, THE PLUGIN).
 *  Claude Code starts it with every session and talks to it over stdio. */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import pkg from '../../package.json' with { type: 'json' }
import { addressOf, type ToolWithAddress } from '../domain/commands/address.ts'
import { commands } from '../domain/commands/index.ts'
import type { FrameIn, FrameOut } from '../domain/contracts/http.ts'
import { findDojoRootFrom, readRuntimeFiles } from '../probe.ts'

// ── Which agent, and which dojo ──────────────────────────────────

/** Only `jean agent start` sets it. */
const { JEAN_AGENT, JEAN_ROLE, JEAN_DOJO, JEAN_READINESS_TIMEOUT_MS } = process.env
const AGENT = JEAN_AGENT ?? ''
/** `jean setup` puts the plugin into every session on the machine. One that isn't an
 *  agent's gets no instructions, no tools and no connection. */
const isAgent = AGENT !== ''
/** Whose tools and instructions it has. */
const ROLE = JEAN_ROLE === 'sensei' ? 'sensei' : 'worker'
const SESSION_ID = crypto.randomUUID()

function dojoRoot(): string | null {
  // Another folder's `.jean` isn't a dojo's.
  if (JEAN_DOJO && existsSync(resolve(JEAN_DOJO, '.jean', 'jean.config.json'))) return JEAN_DOJO
  return findDojoRootFrom(process.env.CLAUDE_PROJECT_DIR || process.cwd())
}
const ROOT = dojoRoot()

/** Read each time: it is another one after a restart. Without one nothing is tried, since
 *  at a usual port another dojo could answer. */
const portNow = (): number | null => (ROOT === null ? null : readRuntimeFiles(resolve(ROOT, '.jean')).port)

const log = (text: string) => void process.stderr.write(`[jean] ${text}\n`)

const instructions = [
  ROLE === 'sensei'
    ? `You are the sensei (orchestrator) in the Jean system, agent "${AGENT}".`
    : `You are connected to the Jean orchestration system as agent "${AGENT}".`,
  `Before you do anything else, load the skills jean-${ROLE} and context, and follow them.`,
  "Messages to you land in YOUR MAILBOX on infra; what reaches your session is infra's announcement (a push or the inbox line on a response). When one arrives: read the mailbox with the `inbox` tool (`view: 'full'` returns full payloads with ack codes), act on what it says, then `ack({messages: [{id, code}, ...]})` for what you handled or decided about. Neither reading nor answering is acking — infra keeps re-announcing while anything sits unacked.",
  ...(ROLE === 'worker'
    ? ["The sensei doesn't see your session. What it should know, you tell it with `send`, `comment` or `hand_back`."]
    : []),
].join('\n')

const mcp = new Server(
  { name: 'jean', version: pkg.version },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, ...(isAgent && { instructions }) },
)

// ── The tools ────────────────────────────────────────────────────

const NOT_RUNNING = "Jean isn't running for this dojo, so nothing was done. `jean infra start` starts it."
/** So many characters of an answer fit into a session. */
const MOST = 48_000

/** Why the server refused this session. No call is let through then. */
let refusal: string | undefined

type Fields = Readonly<Record<string, unknown>>
type Shown = { text: string; isError: boolean }

function requestFor(tool: ToolWithAddress, fields: Fields): { method: string; path: string; body?: unknown } {
  const [method = '', place = ''] = addressOf(tool).split(' ')
  if (method === 'POST') return { method, path: place, body: fields }
  const { taskId = '', ...others } = fields
  const query = Object.entries(tool === 'get_task' ? others : fields)
  const search = new URLSearchParams(query.map(([name, value]): [string, string] => [name, String(value)]))
  return { method, path: `${place.replace('<id>', encodeURIComponent(String(taskId)))}?${search}` }
}

async function ask(method: string, path: string, body?: unknown): Promise<Shown & { inboxLine: string | null }> {
  const res = await fetch(`http://127.0.0.1:${portNow()}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      // A header has only Latin letters.
      'x-jean-agent': encodeURIComponent(AGENT),
      'x-jean-version': pkg.version,
    },
    ...(method !== 'GET' && body !== undefined && { body: JSON.stringify(body) }),
  })
  const answer = (await res.json()) as { text?: string; error?: string }
  const text = (res.ok ? answer.text : answer.error) ?? JSON.stringify(answer)
  return { text, isError: !res.ok, inboxLine: res.headers.get('x-jean-inbox') }
}

function cut(text: string): string {
  const more = text.length - MOST
  return more > 0 ? `${text.slice(0, MOST)}\n\n[truncated: ${more} more characters]` : text
}

async function use(tool: string, given: Fields): Promise<Shown> {
  const failed = (text: string): Shown => ({ text, isError: true })
  if (refusal !== undefined) return failed(refusal)
  if (portNow() === null) return failed(NOT_RUNNING)
  try {
    if (tool !== 'infra') {
      const { method, path, body } = requestFor(tool as ToolWithAddress, given)
      return withLine(await ask(method, path, body))
    }
    // The one tool that has no address of its own, so nobody else checks it.
    const checked = commands.check('infra', given, { role: ROLE })
    if (!checked.ok) return failed(checked.text)
    const { method, path, body } = checked.fields
    const answer = await ask(method, path, body)
    return withLine({ ...answer, text: cut(answer.text) })
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/[.?!]+$/, '')
    return failed(`Jean didn't answer: ${reason}. Look whether it was done before you try again.`)
  }
}

const withLine = ({ text, isError, inboxLine }: Awaited<ReturnType<typeof ask>>): Shown => ({
  text: inboxLine === null ? text : `${text}\n\n${inboxLine}`,
  isError,
})

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: isAgent ? [...commands.toolsFor(ROLE)] : [] }))
if (isAgent) {
  mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { text, isError } = await use(params.name, params.arguments ?? {})
    return { content: [{ type: 'text', text }], ...(isError && { isError }) }
  })
}

// ── The connection, which says that the agent is there ───────────

let ws: WebSocket | undefined

function connect(): void {
  const port = portNow()
  if (port === null) {
    again()
    return
  }
  const url = `ws://127.0.0.1:${port}/ws`
  ws = new WebSocket(url)
  ws.onopen = () => {
    log(`connected to infra at ${url} as "${AGENT}"`)
    const role = (JEAN_ROLE ?? 'worker') as FrameIn['role']
    const frame: FrameIn = { type: 'register', agent: AGENT, role, version: pkg.version, sessionId: SESSION_ID }
    ws?.send(JSON.stringify(frame))
  }
  ws.onmessage = ({ data }) => {
    const frame = JSON.parse(String(data)) as FrameOut
    if (frame.type === 'error') {
      refusal = frame.message
      log(`refused: ${refusal}`)
    }
    if (frame.type === 'deliver') {
      const meta = { from: frame.from, agent: AGENT, ts: new Date().toISOString() }
      void mcp.notification({ method: 'notifications/claude/channel', params: { content: frame.text, meta } })
    }
  }
  ws.onclose = again
}

function again(): void {
  if (refusal === undefined) setTimeout(connect, 2_000)
}

let isStarted = !isAgent

/** Not before the session is ready to hear: the first announcement comes with the
 *  registration, and nobody would notice that it was lost. Without a sign it registers all
 *  the same, or the agent would look as if nobody had started it. */
function start(): void {
  clearTimeout(waiting)
  if (isStarted) return
  isStarted = true
  connect()
}
const waiting = setTimeout(start, Number(JEAN_READINESS_TIMEOUT_MS) || 30_000)
mcp.oninitialized = start

await mcp.connect(new StdioServerTransport())

// Claude Code has ended. The SDK doesn't notice.
process.stdin.on('end', () => {
  ws?.close()
  process.exit(0)
})
