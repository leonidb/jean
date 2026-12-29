/** What the server does with the log's file before it takes the first call. */

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FORMAT } from '../domain/contracts/events.ts'
import { type AdapterHandle, createAdapterServer } from './server.ts'

const servers: AdapterHandle[] = []
const dirs: string[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function logWith(content: string): { dataDir: string; path: string } {
  const dataDir = mkdtempSync(join(tmpdir(), 'jean-log-start-'))
  dirs.push(dataDir)
  const path = join(dataDir, 'history.jsonl')
  writeFileSync(path, content)
  return { dataDir, path }
}

async function start(dataDir: string): Promise<AdapterHandle> {
  const server = await createAdapterServer({ dataDir })
  servers.push(server)
  return server
}

const line = (id: number, more: object = {}): string =>
  JSON.stringify({
    id,
    stream: 'agent-chat',
    type: 'reply',
    ts: '2026-01-01T00:00:00.000Z',
    ...more,
    data: { agent: 'chat', text: 'hi' },
  })
const CUT = '{"id":3,"stre'

describe('the server opens the log', () => {
  test('from a newer Jean: it does not start, and the file stays as it was, cut line included', async () => {
    const log = `${line(1)}\n${line(2, { format: FORMAT + 1 })}\n${CUT}`
    const { dataDir, path } = logWith(log)
    await expect(start(dataDir)).rejects.toThrow('newer Jean')
    expect(readFileSync(path, 'utf8')).toBe(log)
  })

  test('with a line cut short: the line goes, and the next event is readable', async () => {
    const { dataDir, path } = logWith(`${line(1)}\n${line(2)}\n${CUT}`)
    const server = await start(dataDir)
    await server.recordEvent('disconnect', 'agent-builder', { agent: 'builder' })
    const lines = readFileSync(path, 'utf8').trimEnd().split('\n')
    expect(lines.slice(0, 2)).toEqual([line(1), line(2)])
    expect(lines.slice(2).map((l) => JSON.parse(l).format)).not.toContain(undefined)
    expect(JSON.parse(lines.at(-1) as string)).toMatchObject({ type: 'disconnect', format: FORMAT })
  })

  test('with older events: they are answered in the current form', async () => {
    const { dataDir } = logWith(`${line(1)}\n`)
    const server = await start(dataDir)
    const { events } = (await (await fetch(`http://127.0.0.1:${server.port}/history?raw=true`)).json()) as {
      events: { id: number; type: string }[]
    }
    expect(events.find((e) => e.id === 1)?.type).toBe('send')
  })
})
