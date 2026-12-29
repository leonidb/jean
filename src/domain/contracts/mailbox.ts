/**
 * The mailbox contract — pairs, membership, views, acknowledgement
 * (spec §2, P1–P7, P10; design §3, §11).
 *
 * ── THE MODEL ──
 *
 * Pending is the set of unacknowledged **(recipient, event) pairs** — a
 * definition, not a status flag (P4). An event with no recipients never
 * enters pending; an event leaves pending when its last recipient clears its
 * own pair. A mailbox is one agent's pairs (§1). Every acknowledgement is
 * per-pair: **no agent's acknowledgement can consume another agent's mail**
 * (§2). Authorization falls out of the model rather than sitting beside it:
 * a caller clears a pair only if THE CALLER'S OWN pair exists — a
 * non-recipient has no pair to clear, so a leaked code confers nothing (P5).
 *
 * ── ONE MEMBERSHIP FUNCTION (P2) ──
 *
 * `mailboxOf` is the only membership function. Views, selections, counts and
 * observer reads are all derived from it — the contract deliberately gives a
 * second path no seam to exist in. This is structural; the conformance suite
 * additionally checks agreement behaviourally, and the fixture's randomized
 * runs are the standing detector for a parallel path added later.
 *
 * ── THE FOLD, and history (P3, data compatibility) ──
 *
 * `fold` consumes the log one event at a time. Resolution is decided at
 * creation (spec §1), and the fold receives it as an INJECTED RESOLVER
 * (`recipientsOf`), composed by the caller from the declared resolution and
 * the context current as of that event (ruled, task 083 — D2's finding).
 * This module never imports the resolution implementation (§3) and never
 * derives recipients itself (P2: that would be a second membership path —
 * the louder prohibition). The composed resolver IS the declared
 * resolution; a conformance suite may inject a scripted table instead,
 * which is what makes its scripted cases independent of the resolution
 * module's correctness.
 *
 * Ack events fold by their own record — tolerant of history, permanently:
 *   - a HISTORICAL ack (`{eventIds}`, no `caller`) clears EVERY pair of the
 *     named events. That is the old shared-flag semantics, preserved for
 *     replay: refusing it would resurrect months of cleared mail at boot.
 *   - an ATTRIBUTED ack folds from `caller` + **`cleared`** — what the
 *     decision actually cleared — NEVER from `pairs`, which is the verbatim
 *     presented input and includes misses (wrong codes, already-cleared).
 *     Replaying `pairs` would clear at replay what did not clear live.
 *
 * ── ACKNOWLEDGEMENT IS A DECISION (design §11) ──
 *
 * `applyAck` returns a Decision: the next state, the cleared pairs, and the
 * DATA OF THE SINGLE ACK EVENT the shell appends. The record carries
 * attribution (P6: the clearing record names the clearer, per pair) and the
 * delivery evidence for each cleared pair, supplied by the shell as a plain
 * value at decision time. One append; nothing is consulted mid-write; there
 * is no order to preserve — the old ledger weld has no counterpart here.
 * Evidence is the adapter's operational knowledge ("what did I hand over,
 * how") and enters the log only inside this record; `deliveredVia === undefined`
 * means unknown, never "not delivered".
 *
 * WHAT DIDN'T CLEAR IS SAID (2026-12-28). The right pairs of a call count,
 * whatever the others are, and the decision names every id that cleared nothing,
 * and why. A wrong code is an error: the message is still waiting. An id that isn't
 * in the mailbox is `missing`, as in a selection, and no error: it was acknowledged
 * before, or was never the caller's. The state holds only what is pending, so it
 * can't tell which. A pair without an id or a code is malformed: the shell refuses
 * the whole call.
 *
 * ── CODES (P5, §1) ──
 *
 * An ack code is a deterministic function of the event's FULL content —
 * envelope and data — so nothing derivable from a summary line (id, sender,
 * first words) may suffice. The agent gets it only with the whole message made
 * from that event (`messages.ts`), so possession proves that it was fetched.
 * One event is one pair, one message and one code: nothing is ever grouped
 * (ruled 2026-12-27), so a message doesn't change with what else is unread.
 * Stable across restarts and replays. Codes are issued by the fetch view only;
 * the summary never carries them (P7: an id is knowable from a summary, a code
 * is not). DOCUMENTED ASSUMPTION (090, declined as a pin):
 * the derivation reads the event AS STORED — data key order is part of
 * content, and stability holds because the store's round-trip preserves it;
 * canonicalization would buy nothing while a single store writes the log.
 *
 * ── VIEWS (P7, P10) ──
 *
 * Two views of ONE mailbox, `summary` and `full`. Only the full one, here a
 * FETCH, carries payloads and codes. What an agent sees of an event is its
 * message: the shell puts `messageFor` between this module and the agent, for the
 * summary's preview too. All reads are pure functions of (state, arguments) —
 * they mutate nothing (P7: progress is only by acknowledgement) and cache
 * nothing (P10: every answer is derived from the state passed in; a second
 * source for "what is mine" is the 059 class).
 *
 * A FETCH HAS THE BLOCKING MAIL FIRST, then the rest, each in log order (ruled
 * 2026-12-27), and the summary has the same order. If not all of it fits into one
 * answer, the shell leaves out whole messages from the end and says how many, so
 * what a human wrote is never what is missing while anything else is there.
 *
 * NO KIND OF EVENT AND NO GROUP in the summary: an agent doesn't know the kinds,
 * and a preview starts with Jean's sentence, so it says which messages are the
 * human's.
 *
 * What the types cannot enforce, and what does: that codes really are
 * content-derived, that historical acks fold as described, that authorization
 * refuses a non-recipient, that the views agree with `mailboxOf`, and that both
 * have the blocking mail first — all held by `mailbox.conformance.test.ts`;
 * the randomized replay runs hold the rest.
 */

import type { AgentName, AgentRole, DeliveredVia, StoredEvent } from './vocabulary.ts'

// ── Pairs and state ──────────────────────────────────────────────

/** §2's unit: one recipient's claim on one event. */
export type MailPair = { recipient: AgentName; eventId: number }

/** The injected resolver: an event's recipients per the declared resolution,
 *  with the context current as of that event already bound in. The shell
 *  composes `(e) => resolution.resolve(e, ctxAtEvent)`; a test may inject a
 *  scripted table. The fold's ONLY source of membership. */
export type RecipientsOf = (event: StoredEvent) => readonly AgentName[]

/** The injected authorship fact for classification (ruled, task 090 —
 *  D2's local sender heuristic had already drifted from `resolution.authorOf`
 *  on a kind it never expected to meet). The caller composes it from THE ONE
 *  authorship source, restricted to the SPEECH kinds — `send`, `task-comment`,
 *  `memory`: `(e) => SPEECH.has(e.type) ? resolution.authorOf(e)
 *  : undefined`. The restriction is part of the composition and lives with
 *  it: a lifecycle change by a human (a task-status with a user actor) is an
 *  act, not speech, and must not jump the queue as the human's mail. */
export type SenderOf = (event: StoredEvent) => AgentName | undefined

/** The facts every view consumes — injected functions, no local heuristics
 *  behind them. */
export type ViewFacts = {
  roleOf: (name: AgentName) => AgentRole | undefined
  senderOf: SenderOf
  /** The event's message for this reader, `text` and then `quote`. */
  wordsOf: (event: StoredEvent) => string
}

/** Opaque — constructed by `initial()`, evolved by `fold`, read through the
 *  contract's functions only. Its internals are the implementation's. */
export type MailboxState = { readonly __mailboxState: true }

// ── Codes ────────────────────────────────────────────────────────

export type AckCode = string

/** One requested clearing: the event and the code proving it was fetched. The
 *  tool calls them `messages`, the `ack` event `pairs`. */
export type AckPair = { id: number; code: AckCode }

// ── The ack decision ─────────────────────────────────────────────

export type ClearedPair = {
  eventId: number
  /** How the event reached the caller, from the shell's evidence. Absent =
   *  unknown — never "not delivered". */
  deliveredVia?: DeliveredVia
}

/**
 * The data of the single `ack` event the shell appends for this decision.
 * Extends the historical shape additively (vocabulary `AckData`): old folds
 * read `eventIds` and still clear correctly during a fallback window; new
 * folds read `caller` + `pairs` and clear per-pair.
 */
export type AckRecordData = {
  /** The cleared events' ids — the historical field, kept so the OLD fold
   *  can read a NEW record (shrinks the switch's one-way door). */
  eventIds: number[]
  /** P6: the agent whose pairs were cleared — the clearing record names the
   *  clearer. */
  caller: AgentName
  /** What the caller presented, verbatim — including pairs that cleared
   *  nothing (wrong code, already cleared), so the record is auditable.
   *  AUDIT DATA ONLY: the fold never reads this field. */
  pairs: AckPair[]
  /** What actually cleared, with delivery evidence embedded per pair. THIS
   *  is what the fold replays (with `caller`) — the state change itself. */
  cleared: ClearedPair[]
}

/** An id that cleared nothing, for the answer only: the fold never reads it. */
export type NotCleared = { eventId: number; why: 'wrong-code' | 'missing' }

export type AckDecision = {
  next: MailboxState
  /** The caller's pairs this decision cleared — every entry names the caller
   *  implicitly; no other agent's pair can appear here (§2). */
  cleared: readonly ClearedPair[]
  /** Each id once, and none that another pair of the same call cleared. */
  notCleared: readonly NotCleared[]
  /** Append exactly this, once. It is appended even if nothing cleared, since its
   *  pairs stand nowhere else. */
  record: AckRecordData
}

// ── Views ────────────────────────────────────────────────────────

/** For the announcement, the inbox line and the answer to `ack`, not a view. */
export type MailboxCounts = {
  /** From the human: the sender resolves to role 'user'. */
  blocking: number
  total: number
}

export type SummaryLine = {
  id: number
  /** Who wrote it. Undefined if nobody did, as with a changed status. */
  from: AgentName | undefined
  /** The start of the message — enough to triage, not enough to derive a
   *  code from. */
  preview: string
  ageMs: number
}

/** Fetch is the only view carrying payloads and codes (P5/P7). */
export type FetchedEvent = { event: StoredEvent; code: AckCode }

/** A fetch of certain ids. Selection happens INSIDE the reader's mailbox: an id
 *  outside it is a miss, never a disclosure. */
export type Selection = {
  events: readonly FetchedEvent[]
  /** Always present, even when empty — "all found" and "silently dropped" must
   *  not be the same response. */
  missing: readonly number[]
}

// ── The contract ─────────────────────────────────────────────────

/** One implementation object: `export const mailbox: MailboxContract`
 *  (src/domain/mailbox/ and nowhere else — task D2). */
export type MailboxContract = {
  initial: () => MailboxState

  /** Fold one event. `recipientsOf` is the injected resolver (see its type).
   *  Unknown kinds are history; ack events fold by their own record
   *  (historical: all pairs of the ids; attributed: the caller's pairs). */
  fold: (state: MailboxState, event: StoredEvent, recipientsOf: RecipientsOf) => MailboxState

  /** THE membership function (P2). One agent's pending events, log order. */
  mailboxOf: (state: MailboxState, agent: AgentName) => readonly StoredEvent[]

  /** Every unacknowledged pair — the observer read; P4's definition made
   *  visible. Must equal the union of every agent's mailbox exactly. */
  pendingPairs: (state: MailboxState) => readonly MailPair[]

  /** Deterministic over the event's full content; stable across restarts. */
  codeFor: (event: StoredEvent) => AckCode

  countsFor: (state: MailboxState, agent: AgentName, facts: ViewFacts) => MailboxCounts

  /** The whole mailbox, blocking mail first. */
  summaryFor: (state: MailboxState, agent: AgentName, facts: ViewFacts, now: number) => readonly SummaryLine[]

  /** The whole mailbox with codes, in the same order; `select` narrows it to some
   *  ids and keeps that order. */
  fetchFor: (state: MailboxState, agent: AgentName, facts: ViewFacts) => readonly FetchedEvent[]

  select: (state: MailboxState, agent: AgentName, ids: readonly number[], facts: ViewFacts) => Selection

  /**
   * The clearing decision (P5, P6, §2). A pair clears iff the caller's own
   * pair exists AND the code matches the event. Any other pair clears nothing,
   * stands in `notCleared`, and doesn't stop the rest. `deliveredVia` is the
   * shell's evidence, consulted only to embed marks into the record.
   */
  applyAck: (
    state: MailboxState,
    caller: AgentName,
    pairs: readonly AckPair[],
    deliveredVia: (eventId: number) => DeliveredVia | undefined,
  ) => AckDecision

  /** Idempotent answer: of the requested ids, how many are NOT currently
   *  held by the caller. Two racing ackers of one pair both read success —
   *  which one did the clearing is a distinction nobody needs. DOCUMENTED
   *  LIMIT (blessed, task 083): an id whose event has fully cleared — or
   *  never existed — also counts, because the state is bounded by PENDING,
   *  not by the log; distinguishing cleared-long-ago from never-held needs
   *  the log, and attribution questions are answered there, not here. The
   *  live path is unaffected: a non-recipient acking a PENDING event of
   *  someone else's still reads 0 (its pair never existed while the entry
   *  does), which is what the authorization test pins. */
  acknowledgedCount: (stateAfter: MailboxState, caller: AgentName, requestedIds: readonly number[]) => number
}
