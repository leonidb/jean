/**
 * Event sourcing primitives.
 *
 * Generic types — no domain knowledge. Jean-specific events,
 * reducers, and projections live in src/infra/.
 */

// ── Time ─────────────────────────────────────────────────────────

/** A point in time, the one form for all of them: ISO 8601 in UTC with
 *  milliseconds, such as 2026-03-04T10:42:15.120Z. A caller can give another
 *  offset, and it is turned into this before anything else sees it. Only inside a
 *  module can a moment be the clock's own number instead, never in an event or an
 *  answer. */
export type Time = string

// ── Events ───────────────────────────────────────────────────────

/** Stored event — envelope assigned by the store + domain payload. */
export type StoredEvent<T = unknown> = {
  id: number // monotonic, assigned by store
  stream: string // grouping key (e.g. "task-12", "agent-scratch")
  type: string // event discriminator (e.g. "task-created")
  ts: Time // assigned by store
  format?: number // the domain's format number; the store writes the one it is given
  more?: true // the next event belongs to the same group; the last one of a group has none
  data: T // domain payload
}

/** What callers pass to append. Store assigns id and ts. */
export type NewEvent<T = unknown> = {
  stream: string
  type: string
  data: T
}

// ── Reducer ──────────────────────────────────────────────────────

/** Pure function: fold one event into state. */
export type Reducer<S, E extends StoredEvent = StoredEvent> = (state: S, event: E) => S

// ── Snapshot ─────────────────────────────────────────────────────

export type Snapshot<S> = {
  state: S
  lastEventId: number
  ts: Time
}

// ── Backends (swappable I/O) ─────────────────────────────────────

export type StoreBackend = {
  append(event: StoredEvent): Promise<void>
  readAll(): Promise<StoredEvent[]>
  lastId(): Promise<number>
}

export type SnapshotBackend<S> = {
  load(name: string): Promise<Snapshot<S> | null>
  save(name: string, snapshot: Snapshot<S>): Promise<void>
}
