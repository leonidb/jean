/** What is memorized, and what a search finds, in which order (`contracts/knowledge.ts`). */

import type { KnowledgeContract, SearchDoc, SearchHit, SearchIndex } from '../contracts/knowledge.ts'

// ── Words ────────────────────────────────────────────────────────

/** They stand in every text and say nothing about its topic. */
const COMMON: ReadonlySet<string> = new Set(
  (
    'a an the and or but if of at by for with about to from in on out is are was were be been being am do does did ' +
    'have has had i me my we our you your it its this that these those he she they them what which who whom when ' +
    'where why how not no so as than too can will would should could get got'
  ).split(' '),
)

type Word = { word: string; at: number }

/** The words of a text that can be found, and where they stand. */
const wordsIn = (text: string): Word[] =>
  Array.from(text.matchAll(/[\p{L}\p{N}]+/gu), ({ 0: found, index }) => ({
    word: found.toLowerCase(),
    at: index,
  })).filter(({ word }) => !COMMON.has(word))
const wordSet = (text: string): ReadonlySet<string> => new Set(wordsIn(text).map(({ word }) => word))

// ── The index ────────────────────────────────────────────────────

/** What a word counts for by where it stands. How often it stands there doesn't matter, so a page
 *  about a topic always comes before one that only mentions it. */
const WEIGHTS = { title: 4, description: 4, headings: 2, body: 1 } as const
const FIELDS = Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]

type Indexed = { doc: SearchDoc; words: Readonly<Record<keyof typeof WEIGHTS, ReadonlySet<string>>> }

const indexOf = (docs: readonly Indexed[]): SearchIndex => docs as unknown as SearchIndex
const docsIn = (index: SearchIndex): readonly Indexed[] => index as unknown as readonly Indexed[]

const weightOf = (word: string, { words }: Indexed): number =>
  FIELDS.reduce((sum, field) => sum + (words[field].has(word) ? WEIGHTS[field] : 0), 0)

// ── Snippets ─────────────────────────────────────────────────────

const SNIPPET = 200

/** The part of a text where most of the different words stand together. */
function snippetOf(body: string, words: ReadonlySet<string>): string | undefined {
  const text = body.replace(/\s+/g, ' ').trim()
  if (text === '') return undefined
  const found = wordsIn(text).filter(({ word }) => words.has(word))
  let best = { at: 0, together: 0 }
  for (const [i, { at }] of found.entries()) {
    const together = new Set<string>()
    for (let j = i; j < found.length && (found[j] as Word).at < at + SNIPPET; j++) together.add((found[j] as Word).word)
    if (together.size > best.together) best = { at, together: together.size }
  }
  const start = Math.max(0, best.at - 20)
  const end = start + SNIPPET
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

/** A memory and the conversation are in the result whole. */
function hitOf({ found, body }: SearchDoc, words: ReadonlySet<string>): SearchHit {
  const snippet = found.source === 'wiki' || found.source === 'task' ? snippetOf(body, words) : undefined
  return { ...found, ...(snippet !== undefined && { snippet }) }
}

// ── The contract ─────────────────────────────────────────────────

export const knowledge: KnowledgeContract = {
  admitMemory({ agent = '', role, text = '', taskId }) {
    const [who, words] = [agent.trim(), text.trim()]
    if (who === '' || role === undefined || words === '') return { ok: false, refusal: { kind: 'missing-fields' } }
    return { ok: true, data: { agent: who, role, text: words, ...(taskId !== undefined && { taskId }) } }
  },

  buildIndex(docs) {
    const ids = new Set<string>()
    for (const { id } of docs) {
      if (ids.has(id)) return { ok: false, refusal: { kind: 'duplicate-doc-id', id } }
      ids.add(id)
    }
    const indexed = docs.map((doc) => ({
      doc,
      words: {
        title: wordSet(doc.title),
        description: wordSet(doc.description),
        headings: wordSet(doc.headings),
        body: wordSet(doc.body),
      },
    }))
    return { ok: true, index: indexOf(indexed) }
  },

  search(index, query, limit) {
    const words = wordSet(query)
    if (words.size === 0) return { ok: false, refusal: { kind: 'only-common-words' } }
    const found = docsIn(index)
      .map((indexed) => ({
        doc: indexed.doc,
        weight: [...words].reduce((sum, word) => sum + weightOf(word, indexed), 0),
      }))
      .filter(({ weight }) => weight > 0)
      // By id among equals, or the order would depend on how the files were read.
      .sort((a, b) => b.weight - a.weight || (a.doc.id < b.doc.id ? -1 : 1))
    const results = found.slice(0, limit).map(({ doc }) => hitOf(doc, words))
    const more = found.length - results.length
    return { ok: true, result: { results, ...(more > 0 && { more }) } }
  },

  parsePage(raw) {
    const text = raw.replace(/\r\n/g, '\n')
    const header = text.match(/^---\n([\s\S]*?)\n---\n?/)
    const body = text.slice(header?.[0].length ?? 0)
    // The line itself and the indented ones after it, without the sign for a folded text.
    const [, described = ''] = header?.[1]?.match(/^description:(.*(?:\n[ \t]+\S.*)*)/m) ?? []
    const description = described
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[>|][-+0-9]*(?: |$)/, '')
    const headings = Array.from(body.matchAll(/^#{1,3}\s+(.+)$/gm), ([, heading]) => heading).join(' · ')
    return { description, headings, body }
  },

  memoryDocs: (recent) =>
    recent.map(({ id, ...memory }) => ({
      id: `memory-${id}`,
      found: { source: 'memory', ...memory },
      title: '',
      // How it opens is what it is about.
      description: memory.text.slice(0, 120),
      headings: '',
      body: memory.text,
    })),

  taskDocs: (tasks) =>
    tasks.map(({ id, title, description = '', comments }) => ({
      id: `task-${id}`,
      found: { source: 'task', taskId: id, title },
      title,
      description: '',
      headings: String(id),
      body: [description, ...comments].join('\n'),
    })),

  channelDocs(messages, windowSize = 6) {
    const size = Math.max(1, Math.floor(windowSize) || 1)
    const windows = Array.from({ length: Math.ceil(messages.length / size) }, (_, i) =>
      messages.slice(i * size, (i + 1) * size),
    )
    return windows.map((window, i) => ({
      id: `conversation-${i}`,
      found: { source: 'conversation', messages: window },
      title: '',
      description: '',
      headings: '',
      body: window.map(({ text }) => text).join('\n'),
    }))
  },
}
