/**
 * The knowledge contract — memory admission and retrieval ranking
 * (design §3: ranking is domain, the corpus WALK is adapter; old code read
 * under §8's discipline — `retrieval.ts`'s rules extracted as properties,
 * the engine specifics deliberately left out; task 087's report carries the
 * calls).
 *
 * ── THE LINE (design §3, drawn exactly) ──
 *
 * DOMAIN: what makes a memory admissible; what a search-document is; how
 * results rank (the PROPERTIES, not the algorithm); what an empty result promises.
 * ADAPTER: walking the wiki directory, reading files, cursor bookkeeping.
 * The document-shaping transforms (page text → doc, memories → docs, tasks →
 * docs, channel windows → docs) take typed values and are domain; ONLY the
 * filesystem walk that feeds them is not.
 *
 * ── RANKING AS PROPERTIES, not engine pins ──
 *
 * The implementation is free to use any engine (the old one is MiniSearch,
 * field-boosted BM25 + capped fuzzy). What the contract holds:
 *  - LOCATION BEATS DENSITY: a hit in a title/description outranks a hit
 *    buried in a body — the page that is ABOUT a topic names it up top.
 *  - EVERY SEARCH COVERS EVERYTHING: the wiki, the memories not in it yet, every
 *    task whatever its status, with its comments and the notes of hand-backs, and
 *    the conversation with the human. So an empty result has one meaning:
 *    definitively no lexical hit for the query's terms, anywhere. It is the
 *    signal that kills the grep-the-raw-log reflex, so it must never mask a
 *    partial search.
 *  - A RESULT SAYS WHERE TO READ ON: a wiki page the full path of its file, since
 *    every agent works in a folder of its own, and a task its number as `get_task`
 *    takes it. A memory and the conversation can be read nowhere else, so the
 *    result has them whole, with who wrote what and when. Nothing in it is only for
 *    the ranking: the order says that, the best first.
 *  - ONLY WHOLE RESULTS. What is beyond `limit`, or doesn't fit into the answer, is
 *    left out from the end, and `more` says how many.
 *  - COVERAGE AS ORDERING (ruled, task 096): among hits whose matches sit
 *    in the same field tier, matching MORE DISTINCT query terms outranks
 *    matching fewer — and repeating a query term changes nothing (a term's
 *    weight is its presence, not its count in the query). A coverage FLOOR
 *    (excluding weak hits) is deliberately NOT stated: the failure
 *    direction is noise, not a false "nowhere", and a threshold would be
 *    invented policy — if noise bites in practice, that is a ruling to
 *    seek, not a number to guess.
 *  - A query of ONLY stopwords is refused: it has no topical content to find,
 *    and an empty result would say that the dojo knows nothing about it.
 *
 * DUPLICATE DOCUMENT IDS REFUSE LOUDLY (ruled, task 096): the old engine
 * threw; keeping them silently is the silent-repair class. `buildIndex`
 * returns a typed refusal naming the first duplicate.
 *
 * ── MEMORY ADMISSION ──
 *
 * A memory requires an agent, a role, and NON-EMPTY text (trimmed). Agent and
 * role are the caller's, not fields of `memorize` (`commands.ts`). The decision
 * returns the event data the shell appends — the adapter renames, never
 * judges.
 *
 * What the types cannot enforce, and what does: the ranking properties,
 * the empty promise, the refusal shapes and the admission trim are held by
 * `knowledge.conformance.test.ts`.
 */

import type { AgentName, AgentRole, MemoryData, Time } from './vocabulary.ts'

/** What a result says of what it found. */
export type Found =
  /** `file` is the full path, `description` the page's own. */
  | { source: 'wiki'; file: string; description: string }
  | { source: 'task'; taskId: number; title: string }
  /** `taskId`: the task it came up in. */
  | { source: 'memory'; time: Time; agent: AgentName; text: string; taskId?: number }
  /** Some messages in a row, the oldest first. `from` is "human" or an agent's name. */
  | { source: 'conversation'; messages: readonly { time: Time; from: string; text: string }[] }

export type SearchDoc = {
  /** For the index alone, never in a result. */
  id: string
  found: Found
  title: string
  description: string
  headings: string
  body: string
}

/** `snippet`, only for a page and a task: the part of its text where most of the
 *  words stand together. */
export type SearchHit = Found & { snippet?: string }

export type SearchResult = {
  /** Empty: definitively nothing for these terms — never a masked partial search. */
  results: readonly SearchHit[]
  /** How many more there are. Left out if there are none. */
  more?: number
}

export type MemoryCommand = {
  agent?: string
  role?: AgentRole
  text?: string
  taskId?: number
}

export type MemoryDecision = { ok: true; data: MemoryData } | { ok: false; refusal: { kind: 'missing-fields' } }

export type SearchDecision = { ok: true; result: SearchResult } | { ok: false; refusal: { kind: 'only-common-words' } }

/** Opaque index handle — built from docs, queried by search. */
export type SearchIndex = { readonly __searchIndex: true }

/** `export const knowledge: KnowledgeContract` — src/domain/knowledge/ (D7). */
export type KnowledgeContract = {
  admitMemory: (cmd: MemoryCommand) => MemoryDecision

  buildIndex: (
    docs: readonly SearchDoc[],
  ) => { ok: true; index: SearchIndex } | { ok: false; refusal: { kind: 'duplicate-doc-id'; id: string } }
  /** `limit` as the command takes it (`commands.ts`). */
  search: (index: SearchIndex, query: string, limit: number) => SearchDecision

  // Document shaping — pure transforms of typed inputs (the fs walk that
  // produces `rawPage` inputs is the adapter's).
  parsePage: (raw: string) => { description: string; headings: string; body: string }
  memoryDocs: (
    recent: readonly { id: number; time: Time; agent: AgentName; text: string; taskId?: number }[],
  ) => SearchDoc[]
  taskDocs: (
    tasks: readonly { id: number; title: string; description?: string; comments: readonly string[] }[],
  ) => SearchDoc[]
  channelDocs: (messages: readonly { time: Time; from: string; text: string }[], windowSize?: number) => SearchDoc[]
}
