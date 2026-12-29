/** `jean infra stop && jean infra start` is how a dojo gets a new version, so the old
 *  server has to be gone when `stop` returns. */

import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const JEAN = resolve(import.meta.dir, 'jean.ts')
const ends: (() => void)[] = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
})

/** A dojo whose server does `onStop` when it is asked to end. */
async function running(onStop: string) {
  const root = mkdtempSync(join(tmpdir(), 'jean-stop-'))
  const dir = join(root, '.jean')
  mkdirSync(dir)
  writeFileSync(join(dir, 'jean.config.json'), '{}')
  const code = `process.on('SIGTERM', () => { ${onStop} }); setInterval(() => {}, 1000); console.log('ready')`
  const server = Bun.spawn(['bun', '-e', code], { stdout: 'pipe' })
  ends.push(() => {
    server.kill('SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })
  await server.stdout.getReader().read()
  writeFileSync(join(dir, 'infra.pid'), String(server.pid))
  return { root, server, pidFile: join(dir, 'infra.pid') }
}

async function stop(root: string) {
  const env = { ...process.env, JEAN_DOJO: root, JEAN_STOP_TIMEOUT_MS: '1000' }
  const jean = Bun.spawn(['bun', JEAN, 'infra', 'stop'], { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(jean.stdout).text(), new Response(jean.stderr).text()])
  return { out, err, code: await jean.exited }
}

test('jean infra stop returns when the server is gone', async () => {
  const { root, server, pidFile } = await running('setTimeout(() => process.exit(0), 400)')
  const { out, code } = await stop(root)
  expect(server.exitCode).toBe(0)
  expect(out).toContain(`Infrastructure stopped (pid ${server.pid}).`)
  expect(code).toBe(0)
  expect(existsSync(pidFile)).toBe(false)
})

test('jean infra stop says when the server doesn’t end, and leaves it alone', async () => {
  const { root, server, pidFile } = await running('')
  const { out, err, code } = await stop(root)
  expect(err).toContain(`still running (pid ${server.pid})`)
  expect(out).not.toContain('stopped')
  expect(code).toBe(1)
  expect(server.exitCode).toBeNull()
  expect(existsSync(pidFile)).toBe(true)
})
