/** What is waiting for whom, and what clears it (`contracts/mailbox.ts`). */

import type {
  AckCode,
  ClearedPair,
  FetchedEvent,
  MailboxContract,
  MailboxState,
  NotCleared,
  ViewFacts,
} from '../contracts/mailbox.ts'
import type { AgentName, StoredEvent } from '../contracts/vocabulary.ts'

// ── State ────────────────────────────────────────────────────────

/** An event that somebody hasn't cleared yet. It leaves with the last one, so the
 *  state is as small as what is pending, however long the log is. */
type Open = { readonly event: StoredEvent; readonly holders: readonly AgentName[] }
/** By the event's id, in the order of the log. */
type Pending = ReadonlyMap<number, Open>

const pendingOf = (state: MailboxState): Pending => state as unknown as Pending
const stateOf = (pending: Pending): MailboxState => pending as unknown as MailboxState

/** Without a holder, cleared for everybody. */
function clear(state: MailboxState, ids: readonly number[], holder?: AgentName): MailboxState {
  const next = new Map(pendingOf(state))
  for (const id of ids) {
    const open = next.get(id)
    if (!open) continue
    const holders = holder === undefined ? [] : open.holders.filter((name) => name !== holder)
    if (holders.length === 0) next.delete(id)
    else next.set(id, { ...open, holders })
  }
  return stateOf(next)
}

function foldAck(state: MailboxState, { data }: StoredEvent): MailboxState {
  const { caller, cleared, eventIds } = (data ?? {}) as { caller?: unknown; cleared?: unknown; eventIds?: unknown }
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  // A damaged record with a caller must not pass for an old one, which clears for everybody.
  if (typeof caller !== 'string') return clear(state, list(eventIds) as number[])
  return clear(
    state,
    list(cleared).map((pair) => (pair as ClearedPair | null)?.eventId as number),
    caller,
  )
}

// ── Views ────────────────────────────────────────────────────────

const mailboxOf = (state: MailboxState, agent: AgentName): readonly StoredEvent[] =>
  [...pendingOf(state).values()].filter(({ holders }) => holders.includes(agent)).map(({ event }) => event)

/** Changing how a code is made only makes agents fetch again what they had fetched. */
function codeFor({ id, ts, type, stream, data }: StoredEvent): AckCode {
  const content = JSON.stringify([id, ts, type, stream, data])
  return new Bun.CryptoHasher('sha256').update(content).digest('hex').slice(0, 12)
}

function isBlocking(event: StoredEvent, { senderOf, roleOf }: ViewFacts): boolean {
  const sender = senderOf(event)
  return sender !== undefined && roleOf(sender) === 'user'
}

function blockingFirst(state: MailboxState, agent: AgentName, facts: ViewFacts): StoredEvent[] {
  const { blocking = [], rest = [] } = Object.groupBy(mailboxOf(state, agent), (event) =>
    isBlocking(event, facts) ? 'blocking' : 'rest',
  )
  return [...blocking, ...rest]
}

function startOf(quote: string): string {
  const letters = [...quote.replace(/\s+/g, ' ').trim()]
  return letters.length > 80 ? `${letters.slice(0, 80).join('')}…` : letters.join('')
}

const fetchFor = (state: MailboxState, agent: AgentName, facts: ViewFacts): readonly FetchedEvent[] =>
  blockingFirst(state, agent, facts).map((event) => ({ event, code: codeFor(event) }))

// ── The contract ─────────────────────────────────────────────────

export const mailbox: MailboxContract = {
  initial: () => stateOf(new Map()),

  fold(state, event, recipientsOf) {
    if (event.type === 'ack') return foldAck(state, event)
    const holders = recipientsOf(event)
    return holders.length === 0 ? state : stateOf(new Map(pendingOf(state)).set(event.id, { event, holders }))
  },

  mailboxOf,

  pendingPairs: (state) =>
    [...pendingOf(state)].flatMap(([eventId, { holders }]) => holders.map((recipient) => ({ recipient, eventId }))),

  codeFor,

  countsFor(state, agent, facts) {
    const mail = mailboxOf(state, agent)
    return { blocking: mail.filter((event) => isBlocking(event, facts)).length, total: mail.length }
  },

  summaryFor: (state, agent, facts, now) =>
    blockingFirst(state, agent, facts).map((event) => {
      const { text, quote } = facts.wordsOf(event)
      return {
        id: event.id,
        from: facts.senderOf(event),
        text,
        ...(quote !== undefined && { quote: startOf(quote) }),
        ageMs: Math.max(0, now - Date.parse(event.ts)),
      }
    }),

  fetchFor,

  select(state, agent, ids, facts) {
    const events = fetchFor(state, agent, facts).filter(({ event }) => ids.includes(event.id))
    return { events, missing: ids.filter((id) => !events.some(({ event }) => event.id === id)) }
  },

  applyAck(state, caller, pairs, deliveredVia) {
    const cleared = new Map<number, ClearedPair>()
    const failed = new Map<number, NotCleared>()
    for (const { id, code } of pairs) {
      const open = pendingOf(state).get(id)
      if (!open?.holders.includes(caller)) failed.set(id, { eventId: id, why: 'missing' })
      else if (codeFor(open.event) !== code) failed.set(id, { eventId: id, why: 'wrong-code' })
      else {
        const via = deliveredVia(id)
        cleared.set(id, { eventId: id, ...(via !== undefined && { deliveredVia: via }) })
      }
    }
    const eventIds = [...cleared.keys()]
    return {
      next: clear(state, eventIds, caller),
      cleared: [...cleared.values()],
      notCleared: [...failed.values()].filter(({ eventId }) => !cleared.has(eventId)),
      record: {
        eventIds,
        caller,
        pairs: pairs.map(({ id, code }) => ({ id, code })),
        cleared: [...cleared.values()],
      },
    }
  },
}
