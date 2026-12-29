/** What a skill names has to be there: the skill itself under its name, the tools and
 *  the addresses. */

import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDojo } from '../adapter/fixture.ts'
import { commands } from '../domain/commands/index.ts'

const DIR = join(import.meta.dir, 'skills')
const skills = readdirSync(DIR).map((file) => ({ file, text: readFileSync(join(DIR, file), 'utf8') }))
const found = (pattern: RegExp) =>
  skills.flatMap(({ file, text }) => [...text.matchAll(pattern)].map((match) => [file, match[1] as string] as const))

test.each(skills)('$file has a header, with its own name and a description', ({ file, text }) => {
  const header = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
  expect(header.match(/^name: (.*)$/m)?.[1]).toBe(file.replace('.md', ''))
  expect(header).toMatch(/^description: (>\n {2})?\S/m)
})

test('every tool that a skill names exists', () => {
  const tools = commands.toolsFor('sensei').map((tool) => tool.name as string)
  const all = [...tools, ...commands.toolsFor('worker').map((tool) => tool.name as string)]
  // `create_task`, or a call such as memorize({ … })
  const named = [...found(/`([a-z]+(?:_[a-z]+)+)`/g), ...found(/\b([a-z_]+)\(\{/g)]
  expect(named.length).toBeGreaterThan(0)
  expect(named.filter(([, name]) => !all.includes(name))).toEqual([])
})

test('every address that a skill reads from answers', async () => {
  const dojo = await openDojo()
  await dojo.connect('sensei', 'sensei')
  await dojo.do('sensei', 'create_task', { title: 'Faster login page' })
  const addresses = [...found(/127\.0\.0\.1:\$PORT([^"\s]+)/g), ...found(/`GET (\/[^`]*)`/g)]
  expect(addresses.length).toBeGreaterThan(0)
  for (const [file, address] of addresses) {
    const path = address.replace('<id>', '1').replace('<lastEventId>', '0')
    expect([file, address, (await dojo.request('GET', path)).status]).toEqual([file, address, 200])
  }
})
