/**
 * The notifier contract — announcement liveness as a decide→effects unit
 * (spec P8, §1 "Announcement"; design §3 §6 §11; canon S1/S2/E6 as the
 * ruled cadence model).
 *
 * ── WHAT ANNOUNCEMENT IS ──
 *
 * The claim "you have mail", tracked per agent, itself history (spec §1).
 * Distinct from delivery of the events: the mailbox holds the mail; the
 * notifier's whole job is P8 —
 *
 *   an agent with unhandled mail is told, and told again until it acts:
 *   the first announcement follows the mail within a bounded interval;
 *   repeat gaps follow a ladder that never shrinks and is bounded above;
 *   any activity by the agent resets the ladder;
 *   the ladder never terminates while mail is unhandled.
 *
 * The bounds are NAMED CONFIGURATION (injected — never numbers in a
 * contract). Nothing asks whether an agent is busy: busy and unreachable
 * are one case. And deliberately NOT promised: that any single announcement
 * becomes a turn — a session can miss any one wake; the obligation is
 * repetition until the agent acts.
 *
 * ── THE CADENCE MODEL (E6, one mechanism) ──
 *
 * One path, one ladder. When an agent with mail is told next, the first of these
 * that applies:
 *
 *   new mail from the human    at once, whatever the agent is doing
 *   other new mail, or it has  as soon as `nudgeIntervalMs` have passed since its
 *   made a call since it was   last call and since it was last told, so at once if
 *   last told                  neither is that recent
 *   neither                    at the next rung of `backoffMs` since it was last
 *                              told. The first two start the ladder over
 *
 * NEW is what this session of the agent wasn't told of yet. TOLD STAYS TOLD until
 * another session connects, also when the agent makes a call: otherwise a message
 * from the human that it leaves for later would interrupt it after every call.
 * What it hasn't handled stands on the inbox line of each answer, and it is told
 * again once it is quiet. So mail is never silent, and never loud: a mailbox
 * that nobody clears is announced at its rungs, not at every tick.
 *
 * A burst brings one announcement at once and one for the rest, since two of them
 * for mail between agents are at least `nudgeIntervalMs` apart.
 *
 * Per-agent, independent: one agent's ladder never advances another's.
 *
 * ── DECIDE → EFFECTS, WITH OUTCOMES AS DATA ──
 *
 * `decide(state, view)` is pure: it returns the next state and announce
 * INTENTS. The shell performs each intent and reports what happened through
 * `applyOutcome` — also pure. Feedback must be data because P8's ladder
 * depends on it: a REFUSED delivery must not advance the episode (the
 * agent was never told; advancing would silence the ladder — the exact
 * failure P8 exists to prevent), and CARRIAGE (the agent saw its inbox by
 * fetch or piggyback — the adapter's knowledge) makes its ids told. It moves no
 * clock of its own: it comes with a call, and the call is what starts the clock
 * over (`lastActivityAt`). Seeing is not acking (P7); being told is not being
 * done.
 *
 * A DISCHARGE REQUIRES THE IN-FLIGHT IT REPORTS ON (codex, task 098): a report
 * that arrives a second time makes its ids told and advances nothing, or the
 * agent would wait 300s where the rung said 120s.
 *
 * RULED (task 098, confirming D8's default): `decide` does NOT suppress
 * while an announcement is in flight. Through a lawful shell the case is
 * unreachable — executor law (a) reports every outcome before the next
 * decide reads state — so this law chooses the FAILURE MODE of an unlawful
 * one, and the two ways to be wrong are not symmetric: suppression means a
 * shell that ever drops an outcome silences that agent's ladder forever
 * (clause 4's exact failure); emission means a misbehaving shell is noisy,
 * visible, recoverable. Silence is the failure this module exists to
 * prevent, so the uncertainty goes on the noisy side. The second decide
 * re-times the in-flight — the later announcement is the one the agent may
 * have heard, and the ladder measures from it.
 *
 * ── THE EXECUTOR IS A UNIT (design §6 bag-or-unit; §11's residue) ──
 *
 * `NotifierExecutor` members are NOT independent, so its contract states
 * the pair-laws a conformance suite holds:
 *   (a) EFFECT ORDER — one decision's effects are performed in the order
 *       listed, completely, before anything else reads notifier state;
 *   (b) STAMP RIDES ITS DELIVER — the delivery evidence recorded for an
 *       announcement is the evidence OF THAT deliver, never batched apart
 *       from it (the dissolved weld-1's residue, stated as law);
 *   (c) NO INTERLEAVING — one decision's effects never interleave with
 *       another decision's reads (the dissolved weld-2's residue: what was
 *       "announcement is synchronous inside record()" by adjacency is this
 *       law by statement).
 * The laws are STATED here; where they are HELD is split honestly (codex
 * pass, 095): (a) is demonstrated now against the fixture's capturing
 * executor (in the fixture's own always-green suite); (b) and (c) are properties of the SHELL's
 * sequencing and are held by the executor conformance suite that ships
 * WITH the executor implementations — an E-side obligation, recorded in
 * the tracker (R11), not silently deferred.
 *
 * What the types cannot enforce, and what does: every P8 clause, the
 * refused-wake rule, that told stays told, and per-agent independence are held
 * by `notifier.conformance.test.ts`, aimed at the two clusters — episode
 * state is indirectly visible (nothing returns it; it shows only in when
 * announcements happen), and the unassumed inputs (agents with no
 * activity ever, empty mailboxes, unknown agents in outcomes) are pinned.
 */

import type { AgentName, AgentRole, DeliveredVia, StoredEvent } from './vocabulary.ts'

/** Opaque — episodes per agent: what has been announced through, where on
 *  the ladder the agent stands. Indirectly-visible state by design. */
export type NotifierState = { readonly __notifierState: true }

/** The facts one decision consumes — composed by the shell from the
 *  mailbox (membership + classification) and agents (activity) contracts;
 *  facts are the composer's guarantee (R10). */
export type AgentNotifyFacts = {
  name: AgentName
  /** The agent's mailbox, ids in log order — from mailboxOf, nothing else. */
  pendingIds: readonly number[]
  /** Those of them that are from the human, by the mailbox's classification over
   *  the SAME facts the views use. The ids, so that new mail from an agent doesn't
   *  interrupt while an older message from the human is still pending. */
  blockingIds: readonly number[]
  /** Epoch ms of the agent's last call IN ITS CURRENT SESSION, whichever; absent =
   *  never observed, which reads MAXIMALLY QUIET (a fresh session with
   *  waiting mail is announced at once — the ruled reconnect behaviour).
   *  A NEW SESSION STARTS ABSENT (ruled, task 140): the composer drops the
   *  seat's recorded act on register rather than handing the new session
   *  its predecessor's clock. Registering is not an act (H7), and not
   *  inheriting one is not acting either — an act moves this to NOW, a
   *  register moves it to absent; the two reset in opposite directions. */
  lastActivityAt?: number
}

export type NotifierView = {
  now: number
  agents: readonly AgentNotifyFacts[]
}

/** Named configuration (P8: bounds are configuration, not numbers). The
 *  conformance suite asserts the LAWS over arbitrary valid config — a
 *  ladder that shrinks is invalid input, refused by validateConfig. */
export type NotifierConfig = {
  /** S2's quiet-clock: how long an agent with mail from other agents has to be
   *  quiet before it is told. */
  nudgeIntervalMs: number
  /** The repeat ladder — non-empty, NON-SHRINKING (each entry >= the one
   *  before), finite; the last entry repeats forever (bounded above). */
  backoffMs: readonly number[]
}

export type AnnounceEffect = {
  kind: 'announce'
  to: AgentName
  /** Exactly the ids this announcement tells the agent about. */
  ids: readonly number[]
  /** The count-bearing summary line's inputs, not prose — the adapter
   *  renders (core never returns display strings it doesn't have to): "3
   *  messages pending, at least one from the human. Read with the inbox tool;
   *  acking is what clears them." Without blocking mail "3 messages pending.",
   *  and for a single one "1 message pending, from the human." */
  pendingCount: number
  hasBlocking: boolean
}

// ── THE GREETING ─────────────────────────────────────────────────
//
// A sensei decides by itself what to do next, and a new session of it knows nothing
// of what happened before. So it gets a `greet` each time it connects, whatever else
// is waiting: it has a turn, and the message says where to look if it needs to. None
// while an earlier one is still in its mailbox, so there is never more than one.
//
// It is ordinary mail, announced, counted and acknowledged like the rest and in the
// order of the log, so it comes after what was waiting before.
//
// None for a worker. One without mail is meant to wait, and what it should do is the
// sensei's to say, not Jean's.

/** The facts one registration decision consumes, as they were before it. */
export type RegistrationFact = {
  name: AgentName
  role: AgentRole
  /** Whether a `greet` is in its mailbox. */
  hasGreeting: boolean
}

/** The adapter records it as mail for this recipient. Its words are in
 *  `messages.ts`. */
export type GreetEffect = {
  kind: 'greet'
  to: AgentName
}

export type NotifierDecision = {
  next: NotifierState
  effects: readonly AnnounceEffect[]
}

/** What the shell reports back, as data. */
export type NotifyOutcome =
  | {
      kind: 'announced'
      agent: AgentName
      ids: readonly number[]
      /** Did the transport accept the push? Refused = the agent was never
       *  told; the episode must not advance (P8). */
      accepted: boolean
    }
  | {
      /** The agent saw its inbox by its own act (fetch, piggyback). These ids are
       *  told; when it is told again follows from its call. */
      kind: 'carried'
      agent: AgentName
      ids: readonly number[]
      via: DeliveredVia
    }

/**
 * The executor UNIT — see the header's pair-laws (a)–(c). `stamp` records
 * delivery evidence for the ids an accepted announce told the agent about: in
 * memory for the ack's record, and as a line of `activity.jsonl` (`activity.ts`).
 *
 * AN ANNOUNCEMENT IS NO EVENT (ruled 2026-12-28).
 */
export type NotifierExecutor = {
  deliver: (to: AgentName, text: string) => boolean
  stamp: (to: AgentName, via: DeliveredVia, ids: readonly number[]) => void
}

export type ConfigRefusal =
  | { kind: 'empty-ladder' }
  | { kind: 'shrinking-ladder'; at: number }
  | { kind: 'non-positive-interval' }

/** `export const notifier: NotifierContract` — src/domain/notifier/ (D8). */
export type NotifierContract = {
  initial: () => NotifierState

  /** Invalid configuration refuses loudly at composition time — a shrinking
   *  ladder would violate P8 silently forever. */
  validateConfig: (config: NotifierConfig) => { ok: true } | { ok: false; refusal: ConfigRefusal }

  /** Pure. Called on arrival and on the tick — same function (E6: one
   *  mechanism; the trigger is the view's `now`, not the call site). */
  decide: (state: NotifierState, view: NotifierView, config: NotifierConfig) => NotifierDecision

  /** Pure. The shell reports each performed effect's outcome, and carriage
   *  it observed, BEFORE the next decide reads state (executor law (a)). */
  applyOutcome: (state: NotifierState, outcome: NotifyOutcome) => NotifierState

  /** Pure. Every appended event passes here, and only a `register` changes
   *  something: AN EPISODE BELONGS TO A SESSION, NOT A NAME (ruled, task 140).
   *  The process that was told is gone, and the one listening was told
   *  nothing, so the whole episode (ladder position and what was announced)
   *  goes. With `lastActivityAt` absent, the new one is told at once. A
   *  register for a name with no episode is a no-op; a register for one agent
   *  never touches another's.
   *
   *  An agent's own act isn't seen here but in `lastActivityAt`, since most
   *  calls write no event. */
  observeEvent: (state: NotifierState, event: StoredEvent) => NotifierState

  /** Whether a session that registers is greeted: see THE GREETING. */
  greetOnRegistration: (fact: RegistrationFact) => GreetEffect | undefined
}
