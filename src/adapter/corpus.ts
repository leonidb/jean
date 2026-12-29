/** What a search needs from the dojo's files: the wiki's pages, and how far the wiki is. */

import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { SearchDoc } from '../domain/contracts/knowledge.ts'
import { knowledge } from '../domain/knowledge/index.ts'

/** They name every topic, so they would come before the pages they point at. */
const FOR_NAVIGATION: ReadonlySet<string> = new Set(['index', 'log'])

/** What isn't there. Anything else that goes wrong is thrown: a wiki that can't be read
 *  must not look like an empty one. */
function unlessMissing<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/** Every page of the wiki in `dir`. */
export function wikiDocs(dir: string): SearchDoc[] {
  const files = unlessMissing(() => readdirSync(dir)) ?? []
  return files.flatMap((filename): SearchDoc[] => {
    const page = basename(filename, '.md')
    if (!filename.endsWith('.md') || FOR_NAVIGATION.has(page)) return []
    const file = join(dir, filename)
    const raw = unlessMissing(() => readFileSync(file, 'utf8'))
    if (raw === undefined) return []
    const { description, headings, body } = knowledge.parsePage(raw)
    const found = { source: 'wiki', file, description } as const
    return [{ id: `wiki-${page}`, found, title: page.replaceAll('-', ' '), description, headings, body }]
  })
}

/** The last event whose memory the librarian has worked into the wiki. Without a readable
 *  cursor it is 0: better a memory found twice than one not found. */
export async function consolidatedThrough(dataDir: string): Promise<number> {
  try {
    const { lastEventId } = await Bun.file(join(dataDir, '.consolidator', 'cursor.json')).json()
    return Number.isFinite(lastEventId) ? lastEventId : 0
  } catch {
    return 0
  }
}
