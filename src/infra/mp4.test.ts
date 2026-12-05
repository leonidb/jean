import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readVideoMeta } from './mp4.ts'

const dir = mkdtempSync(join(tmpdir(), 'jean-mp4-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const ascii = (s: string) => new TextEncoder().encode(s)
const u32 = (...ns: number[]) => {
  const b = new Uint8Array(4 * ns.length)
  for (const [i, n] of ns.entries()) new DataView(b.buffer).setInt32(4 * i, n)
  return b
}
const cat = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]))
const box = (type: string, ...body: Uint8Array[]) => {
  const b = cat(...body)
  return cat(u32(b.length + 8), ascii(type), b)
}
const ONE = 0x10000
const UPRIGHT = u32(ONE, 0, 0, 0, ONE, 0, 0, 0, 0)
const mdia = (handler: string) => box('mdia', box('hdlr', u32(0, 0), ascii(handler), new Uint8Array(12)))
const trak = (handler: string, w: number, h: number, turned = false) =>
  box(
    'trak',
    box('tkhd', new Uint8Array(40), turned ? u32(0, ONE, 0, -ONE, 0, 0, 0, 0, 0) : UPRIGHT, u32(w * ONE, h * ONE)),
    mdia(handler),
  )
const mvhd = box('mvhd', u32(0, 0, 0, 1000, 12_400), new Uint8Array(80))
const write = (name: string, bytes: Uint8Array) => {
  const path = join(dir, name)
  writeFileSync(path, bytes)
  return path
}

describe('readVideoMeta (task 230)', () => {
  test('reads the video track by its handler, not its position', async () => {
    const moov = box('moov', mvhd, trak('soun', 640, 480), trak('vide', 1920, 1080))
    const path = write('landscape.mp4', cat(box('ftyp', ascii('isom')), moov, box('mdat', new Uint8Array(64))))
    expect(await readVideoMeta(path)).toEqual({ width: 1920, height: 1080, duration: 12, streamable: true })
  })

  test('a turned phone clip arrives upright; moov after a 64-bit mdat is not streamable', async () => {
    const mdat = cat(u32(1), ascii('mdat'), u32(0, 16 + 64), new Uint8Array(64))
    const path = write('portrait.mp4', cat(mdat, box('moov', mvhd, trak('vide', 1920, 1080, true))))
    expect(await readVideoMeta(path)).toEqual({ width: 1080, height: 1920, duration: 12, streamable: false })
  })

  test('version-1 headers, with 64-bit times, read the same', async () => {
    const mvhd1 = box('mvhd', u32(1 << 24, 0, 0, 0, 0, 1000, 0, 7_000), new Uint8Array(80))
    const tkhd1 = box('tkhd', u32(1 << 24), new Uint8Array(48), UPRIGHT, u32(720 * ONE, 1280 * ONE))
    const path = write('v1.mp4', box('moov', mvhd1, box('trak', tkhd1, mdia('vide'))))
    expect(await readVideoMeta(path)).toEqual({ width: 720, height: 1280, duration: 7, streamable: true })
  })

  test('an all-ones duration is unknown, not 49 days', async () => {
    const unknown = box('mvhd', u32(0, 0, 0, 1000, -1), new Uint8Array(80))
    const path = write('live.mp4', box('moov', unknown, trak('vide', 640, 480)))
    expect(await readVideoMeta(path)).toEqual({ width: 640, height: 480, duration: 0, streamable: true })
  })

  test('not an MP4, no video track, a short or cut header, or endless padding reads as null', async () => {
    const full = box('moov', mvhd, trak('vide', 1920, 1080))
    // A tkhd too short for its dimensions, with plausible numbers sitting in the next box.
    const short = box(
      'trak',
      box('tkhd', new Uint8Array(40)),
      box('free', new Uint8Array(28), u32(3 * ONE, 4 * ONE)),
      mdia('vide'),
    )
    const padded = cat(...Array.from({ length: 40 }, () => box('free')), full)
    expect(await readVideoMeta(write('text.mp4', ascii('not a video at all')))).toBeNull()
    expect(await readVideoMeta(write('audio.mp4', box('moov', mvhd, trak('soun', 0, 0))))).toBeNull()
    expect(await readVideoMeta(write('short.mp4', box('moov', mvhd, short)))).toBeNull()
    expect(await readVideoMeta(write('cut.mp4', full.subarray(0, full.length - 10)))).toBeNull()
    expect(await readVideoMeta(write('padded.mp4', padded))).toBeNull()
  })

  // Real files, where this machine can make them: ffmpeg's own layout, not just ours.
  test.skipIf(!Bun.which('ffmpeg'))('agrees with ffmpeg-made clips, plain and rotated', async () => {
    const ff = (...args: string[]) => Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', ...args]).exitCode
    const plain = join(dir, 'plain.mp4')
    const turned = join(dir, 'turned.mp4')
    expect(ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=2', plain)).toBe(0)
    expect(await readVideoMeta(plain)).toEqual({ width: 320, height: 240, duration: 2, streamable: false })
    // -display_rotation arrived in ffmpeg 6.1; an older one checks the plain clip only.
    if (ff('-display_rotation', '90', '-i', plain, '-c', 'copy', '-movflags', '+faststart', turned) !== 0) return
    expect(await readVideoMeta(turned)).toEqual({ width: 240, height: 320, duration: 2, streamable: true })
  })
})
