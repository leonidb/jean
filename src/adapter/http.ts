/** HTTP: who calls, which address, and the answer (`contracts/http.ts`). */

import { type Fields, readFields } from '../domain/commands/fields.ts'
import { commands } from '../domain/commands/index.ts'
import { OBJECT } from '../domain/commands/kinds.ts'
import type { ToolName } from '../domain/contracts/commands.ts'
import type { Call } from '../domain/contracts/core.ts'
import type { HttpError } from '../domain/contracts/http.ts'
import type { AgentName } from '../domain/contracts/vocabulary.ts'
import { OLD_JEAN } from './sessions.ts'
import type { Addresses, Reply, Shell } from './shell.ts'

export type Asked = {
  method: string
  /** With its query, as it came. */
  target: string
  path: string
  query: Readonly<Record<string, string>>
  body: string
  caller: AgentName | undefined
  /** A name without a version: an old plugin. */
  isOld: boolean
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export async function readRequest(req: Request): Promise<Asked> {
  const { pathname: path, search, searchParams } = new URL(req.url)
  const name = req.headers.get('x-jean-agent')
  return {
    method: req.method,
    target: path + search,
    path,
    query: Object.fromEntries(searchParams),
    body: await req.text(),
    caller: name ? decoded(name) : undefined,
    isOld: Boolean(name) && !req.headers.get('x-jean-version'),
  }
}

// ── The tools and their addresses ────────────────────────────────

type Tool = Call['tool']

const TOOLS = new Map((['worker', 'sensei'] as const).flatMap(commands.toolsFor).map((tool) => [tool.name, tool]))
const OWN_ADDRESS: Partial<Record<ToolName, string>> = {
  get_task: 'GET /tasks/<id>',
  list_tasks: 'GET /tasks',
  search: 'GET /context/search',
  inbox: 'GET /inbox',
  ack: 'POST /ack',
  memorize: 'POST /context/memorize',
}
const TOOL_AT = new Map(
  [...TOOLS.keys()].flatMap((name): [string, Tool][] =>
    name === 'infra' ? [] : [[OWN_ADDRESS[name] ?? `POST /commands/${name}`, name]],
  ),
)

/** `/triggers/morning/fire` is `/triggers/<id>/fire` with the id "morning". */
function placeOf(path: string): { place: string; id: string } {
  const [, kind, id, rest = ''] = /^\/(tasks|playbooks|triggers)\/([^/]*)(\/fire)?$/.exec(path) ?? []
  return id === undefined ? { place: path, id: '' } : { place: `/${kind}/<id>${rest}`, id: decoded(id) }
}

/** The body's fields and the query's: both are checked. */
function fieldsOf({ method, query, body }: Asked, needsBody: boolean): Record<string, unknown> | undefined {
  if (method === 'GET' || (body === '' && !needsBody)) return query
  try {
    const fields = OBJECT.read(JSON.parse(body))
    return fields === undefined ? undefined : { ...query, ...fields }
  } catch {
    return undefined
  }
}

const NO_OBJECT: Reply = { ok: false, text: OBJECT.wrong('body') }

export async function answer(request: Asked, addresses: Addresses, { runTool }: Shell): Promise<Reply> {
  const { method, path, caller } = request
  if (request.isOld) return { ok: false, text: OLD_JEAN, status: 426 }
  const { place, id } = placeOf(path)
  const isRead = method === 'GET'

  const tool = TOOL_AT.get(`${method} ${place}`)
  if (tool !== undefined) {
    const fields = fieldsOf(request, true)
    if (fields === undefined) return NO_OBJECT
    const given = tool === 'get_task' && id !== '' ? { ...fields, taskId: id } : fields
    return runTool({ tool, given, caller, ...(isRead && { asText: true }) })
  }

  const address = addresses[`${method} ${place}`]
  if (address === undefined) return { ok: false, text: `There is no ${method} ${path}.`, status: 404 }
  const { fields } = address
  const given = fieldsOf(request, fields === 'unchecked' || takesAny(fields))
  if (given === undefined) return NO_OBJECT
  const checked = fields === 'unchecked' ? given : readFields(path, fields, given, isRead)
  return typeof checked === 'string' ? { ok: false, text: checked } : address.answer(checked, { id, caller })
}

const takesAny = (fields: Fields): boolean => Object.keys(fields).length > 0

// ── The answer ───────────────────────────────────────────────────

const STATUS: Readonly<Record<string, number>> = {
  'unknown-task': 404,
  'unknown-trigger': 404,
  'unknown-playbook': 404,
  'unread-source': 503,
}

export function statusOf(reply: Reply): number {
  if (reply.ok) return 200
  return reply.status ?? (reply.refusal === undefined ? 400 : (STATUS[reply.refusal] ?? 409))
}

export function bodyOf(reply: Reply): object {
  if (reply.ok) return { ...reply.data, text: reply.text }
  const { text, refusal } = reply
  return { error: text, ...(refusal !== undefined && { refusal }) } satisfies HttpError
}

export function failed(error: unknown): Reply {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, '')
  return { ok: false, text: `Jean couldn't finish this: ${reason}. Try again.`, status: 503 }
}

// ── What the activity file has of a call ─────────────────────────

const WRITTEN: ReadonlySet<string> = new Set(['title', 'description', 'text', 'note', 'waitingNote', 'files'])

/** A command's fields, without what somebody wrote. An unknown one could hold anything. */
export function plainFieldsOf(request: Asked): Readonly<Record<string, unknown>> | undefined {
  const tool = TOOL_AT.get(`${request.method} ${request.path}`)
  const given = fieldsOf(request, true)
  if (tool === undefined || tool in OWN_ADDRESS || given === undefined) return undefined
  const names = Object.keys(TOOLS.get(tool)?.inputSchema.properties ?? {})
  return Object.fromEntries(Object.entries(given).filter(([name]) => names.includes(name) && !WRITTEN.has(name)))
}
