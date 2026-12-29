/** Knowledge conformance: what is memorized, what a search finds and in which
 *  order, and what an empty result promises. All pages and words are made up. */

import { describe, expect, test } from 'bun:test'
import { knowledge } from '../knowledge/index.ts'
import type { SearchDoc, SearchHit } from './knowledge.ts'

const TIME = '2026-03-04T10:43:02.006Z'

/** A page of the wiki. What isn't given has nothing to find. */
const page = (id: string, over: Partial<SearchDoc> = {}): SearchDoc => ({
  id,
  found: { source: 'wiki', file: `/home/me/shop/.jean/context/${id}.md`, description: over.description ?? '' },
  title: '',
  description: '',
  headings: '',
  body: '',
  ...over,
})

function decided(docs: readonly SearchDoc[], query: string, limit = 8) {
  const built = knowledge.buildIndex(docs)
  if (!built.ok) throw new Error(`two documents are called ${built.refusal.id}`)
  return knowledge.search(built.index, query, limit)
}
function search(docs: readonly SearchDoc[], query: string, limit?: number) {
  const decision = decided(docs, query, limit)
  if (!decision.ok) throw new Error(decision.refusal.kind)
  return decision.result
}
const placeOf = (hit: SearchHit) => {
  if (hit.source === 'wiki') return hit.file.replace(/^.*\/(.*)\.md$/, '$1')
  return hit.source === 'task' ? hit.taskId : hit.source
}
const places = (docs: readonly SearchDoc[], query: string, limit?: number) =>
  search(docs, query, limit).results.map(placeOf)

describe('what is memorized', () => {
  const memory = { agent: 'builder', role: 'worker', text: '  The form shows first.\n' } as const

  test('is the text without the space around it, with who and the task', () => {
    const data = { agent: 'builder', role: 'worker', text: 'The form shows first.' } as const
    expect(knowledge.admitMemory(memory)).toEqual({ ok: true, data })
    expect(knowledge.admitMemory({ ...memory, taskId: 12 })).toEqual({ ok: true, data: { ...data, taskId: 12 } })
  })

  test('nothing without an agent, a role or words', () => {
    for (const lacking of [{ agent: undefined }, { agent: ' ' }, { role: undefined }, { text: ' \n' }]) {
      expect(knowledge.admitMemory({ ...memory, ...lacking })).toEqual({
        ok: false,
        refusal: { kind: 'missing-fields' },
      })
    }
  })
})

describe('the order of the results', () => {
  const often = 'login '.repeat(50)

  test('the page about a topic comes before one that only mentions it, however often', () => {
    const docs = [
      page('a-mentions', { body: often }),
      page('b-section', { headings: 'The login form' }),
      page('c-described', { description: 'How the login works' }),
      page('d-titled', { title: 'login page' }),
    ]
    expect(places(docs, 'login').slice(0, 2).sort()).toEqual(['c-described', 'd-titled'])
    expect(places(docs, 'login').slice(2)).toEqual(['b-section', 'a-mentions'])
  })

  test('in the same place, more of the words come before fewer, and the fewer aren’t dropped', () => {
    const docs = [page('a-one', { body: often }), page('b-both', { body: 'The login has a timeout.' })]
    expect(places(docs, 'login timeout')).toEqual(['b-both', 'a-one'])
  })

  test('a word given twice counts once', () => {
    const docs = [page('a-login', { body: 'login' }), page('b-more', { body: 'timeout session' })]
    expect(places(docs, 'login login login timeout session')).toEqual(['b-more', 'a-login'])
  })

  test('is always the same, whatever the order of the documents', () => {
    const docs = ['c', 'a', 'b'].map((id) => page(id, { body: 'login' }))
    expect(places(docs, 'login')).toEqual(places(docs.toReversed(), 'login'))
  })
})

describe('what a search promises', () => {
  const docs = [
    page('login', { title: 'login page', body: 'The timeout is 10 seconds.' }),
    page('logo', { title: 'logo' }),
  ]

  test('nothing found means that none of the words is anywhere, as a whole word', () => {
    expect(search(docs, 'zebra')).toEqual({ results: [] })
    expect(search(docs, 'log')).toEqual({ results: [] })
    expect(places(docs, 'zebra TIMEOUT')).toEqual(['login'])
  })

  test('common words find nothing by themselves, and a query of only those is refused', () => {
    expect(places(docs, 'what is the logo')).toEqual(['logo'])
    expect(decided(docs, 'what is the')).toEqual({ ok: false, refusal: { kind: 'only-common-words' } })
  })

  test('the best ones up to the limit, and how many more there are', () => {
    const many = Array.from({ length: 10 }, (_, i) => page(`p${i}`, { body: 'login' }))
    const best = search([...many, page('titled', { title: 'login' })], 'login', 3)
    expect(best.results.map(placeOf)[0]).toBe('titled')
    expect([best.results.length, best.more]).toEqual([3, 8])
    expect(search(many, 'login', 10)).not.toHaveProperty('more')
  })

  test('two documents with one id are refused, or one would be lost quietly', () => {
    expect(knowledge.buildIndex([page('a'), page('b'), page('a')])).toEqual({
      ok: false,
      refusal: { kind: 'duplicate-doc-id', id: 'a' },
    })
  })
})

describe('a result says where to read on', () => {
  test('a page its file, with the words around those found', () => {
    const body = `${'Other things. '.repeat(100)}The session check has a timeout of 10 seconds.${' More.'.repeat(100)}`
    const doc = page('login', { description: 'How the login page works.', body })
    const [hit] = search([doc], 'session timeout').results
    expect(hit).toEqual({ ...doc.found, snippet: expect.stringContaining('session check has a timeout') } as never)
    expect((hit as { snippet: string }).snippet.length).toBeLessThan(400)
  })

  test('a task its number, found by its title, its description, its comments and its number', () => {
    const [one, two] = [
      { id: 12, title: 'Faster login page', description: 'Half a second.', comments: ['It waited for the session.'] },
      { id: 15, title: 'Dark mode', comments: [] },
    ]
    const docs = knowledge.taskDocs([one, two] as never)
    expect(docs).toHaveLength(2)
    for (const query of ['login', 'second', 'session', '12']) expect(places(docs, query), query).toEqual([12])
    expect(search(docs, 'session').results[0]).toEqual({
      source: 'task',
      taskId: 12,
      title: 'Faster login page',
      snippet: expect.stringContaining('waited for the session'),
    } as never)
  })

  test('a memory is there whole, with who wrote it and when', () => {
    const text = `The form shows first. ${'x'.repeat(2000)}`
    const docs = knowledge.memoryDocs([
      { id: 412, time: TIME, agent: 'builder', text, taskId: 12 },
      { id: 415, time: TIME, agent: 'architect', text: 'Dark mode has its own colors.' },
    ])
    expect(search(docs, 'form').results).toEqual([{ source: 'memory', time: TIME, agent: 'builder', text, taskId: 12 }])
    expect(search(docs, 'colors').results[0]).not.toHaveProperty('taskId')
  })

  test('the conversation is there in windows, each whole', () => {
    const messages = Array.from({ length: 14 }, (_, i) => ({
      time: TIME,
      from: i % 2 === 0 ? 'human' : 'sensei',
      text: i === 7 ? 'The login page is slow.' : `Message number${i}.`,
    }))
    const docs = knowledge.channelDocs(messages)
    expect(docs).toHaveLength(3) // six messages in each
    expect(search(docs, 'login').results).toEqual([{ source: 'conversation', messages: messages.slice(6, 12) }])
    // A window of nothing would never end.
    for (const size of [0, -4]) expect(places(knowledge.channelDocs(messages, size), 'login')).toEqual(['conversation'])
  })

  test('ids of different sources never meet', () => {
    const memories = knowledge.memoryDocs([{ id: 12, time: TIME, agent: 'builder', text: 'x' }])
    const tasks = knowledge.taskDocs([{ id: 12, title: 'x', comments: [] }])
    const talk = knowledge.channelDocs([{ time: TIME, from: 'human', text: 'x' }])
    expect(new Set([...memories, ...tasks, ...talk].map(({ id }) => id)).size).toBe(3)
  })
})

describe('a page of the wiki', () => {
  test('has the description of its frontmatter, its headings and its text', () => {
    const raw = [
      '---',
      'description: How the login page works',
      '---',
      '# Login page',
      '',
      '## Timeout',
      'Ten seconds.',
    ]
    for (const newline of ['\n', '\r\n']) {
      const { description, headings, body } = knowledge.parsePage(raw.join(newline))
      expect(description).toBe('How the login page works')
      expect(headings).toContain('Timeout')
      expect(body).toContain('Ten seconds.')
      expect(body).not.toContain('description:')
    }
  })

  test('a description over several lines is one, and a page can have none', () => {
    const folded = '---\ndescription: >\n  How the login\n  page works\ntags: x\n---\nText.'
    expect(knowledge.parsePage(folded).description).toBe('How the login page works')
    expect(knowledge.parsePage('Only text.')).toEqual({ description: '', headings: '', body: 'Only text.' })
  })
})
