/** Who is connected: plugins and pages over the WebSocket, and the bridge and other dojos
 *  that this server holds itself. */

import { agents } from '../domain/agents/index.ts'
import { oneOf } from '../domain/commands/kinds.ts'
import type { FrameOut } from '../domain/contracts/http.ts'
import type { AgentName, AgentRole } from '../domain/contracts/vocabulary.ts'
import { isName } from '../domain/names.ts'

export type Session = {
  name: AgentName
  role: AgentRole
  sessionId?: string
  takesFiles: boolean
  /** Whether it was taken. */
  deliver: (frame: FrameOut) => boolean
  close: () => void
  /** Its last call. */
  calledAt?: number
}

/** Which roles connect. A table, so that a new role can't be forgotten here. */
const CONNECTS: Record<AgentRole, boolean> = { sensei: true, worker: true, user: true, peer: false, librarian: false }
export const ROLE_NAMES = Object.keys(CONNECTS) as readonly AgentRole[]
const CONNECTING = ROLE_NAMES.filter((role) => CONNECTS[role])

export const OLD_JEAN = 'This session runs an older Jean than the server. Close this session and start the agent again.'
export const ONLY_REGISTER = 'Only `register` goes over the WebSocket. Everything else goes over HTTP.'

/** Who wants to come in, from the first frame, or why it can't be. */
export function readRegister(
  frame: Readonly<Record<string, unknown>>,
): Pick<Session, 'name' | 'role' | 'sessionId' | 'takesFiles'> | string {
  const { agent, role, version, sessionId, takesFiles } = frame
  if (!isName(version)) return OLD_JEAN
  if (!isName(agent)) return '`register` needs `agent`.'
  if (!CONNECTING.includes(role as AgentRole)) return oneOf(...CONNECTING).wrong('role')
  return {
    name: agent,
    role: role as AgentRole,
    ...(isName(sessionId) && { sessionId }),
    takesFiles: takesFiles === true,
  }
}

/** Whether a session gets its place, beside those that are there. */
export function placeFor(
  { name, role, sessionId }: Pick<Session, 'name' | 'role' | 'sessionId'>,
  sessions: ReadonlyMap<AgentName, Session>,
): { kind: 'admit' | 'replace' } | { kind: 'refused'; why: string } {
  const there = sessions.get(name)
  const sensei = [...sessions.values()].find((session) => session.role === 'sensei')
  const verdict = agents.decideRegistration({
    name,
    role,
    ...(sessionId !== undefined && { sessionId }),
    ...(there && { incumbent: { live: true, ...(there.sessionId !== undefined && { sessionId: there.sessionId }) } }),
    orchestratorConnected: sensei !== undefined,
  })
  switch (verdict.kind) {
    case 'refuse-reserved':
      return { kind: 'refused', why: `The name \`${name}\` is Jean's own. Choose another one.` }
    case 'refuse-duplicate':
      return { kind: 'refused', why: `The name \`${name}\` is taken: another session is connected with it.` }
    case 'refuse-second-orchestrator':
      return { kind: 'refused', why: `The sensei is connected already, as \`${sensei?.name}\`. A dojo has only one.` }
    default:
      return verdict
  }
}
