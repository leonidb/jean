/**
 * Size and length of an MP4's video track, read from its `moov` header without
 * touching the media data (task 230: Telegram plays dimensionless video square).
 */

export interface VideoMeta {
  width: number
  height: number
  /** Whole seconds; 0 when the header gives no timescale. */
  duration: number
  /** `moov` precedes the media data, so a client can play before the download ends. */
  streamable: boolean
}

const MAX_MOOV = 16 * 1024 * 1024
/** Real files have a handful of top-level boxes; a long run of them is not worth reading. */
const MAX_TOP_BOXES = 32

type Box = { type: string; body: number; next: number }

/** The box's own payload holds `bytes`, so a field read never strays into the next box. */
const fits = (b: Box | undefined, bytes: number): b is Box => !!b && b.body + bytes <= b.next

const fourcc = (v: DataView, at: number) =>
  String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3))

/** The box header at `at`, or null when it does not fit in `end`. Size 0 means "to `end`". */
function boxAt(v: DataView, at: number, end: number): Box | null {
  if (at + 8 > end) return null
  const large = v.getUint32(at) === 1
  if (large && at + 16 > end) return null
  const header = large ? 16 : 8
  const size = (large ? Number(v.getBigUint64(at + 8)) : v.getUint32(at)) || end - at
  if (size < header) return null
  return { type: fourcc(v, at + 4), body: at + header, next: at + size }
}

function children(v: DataView, start: number, end: number): Box[] {
  const out: Box[] = []
  for (let b = boxAt(v, start, end); b && b.next <= end; b = boxAt(v, b.next, end)) out.push(b)
  return out
}

/** Width, height and duration from the body of a `moov` box; null without a video track. */
function parseMoov(bytes: Uint8Array): Omit<VideoMeta, 'streamable'> | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = children(v, 0, v.byteLength)
  let duration = 0
  const mvhd = boxes.find((b) => b.type === 'mvhd')
  const mv1 = fits(mvhd, 20) && v.getUint8(mvhd.body) === 1
  if (fits(mvhd, mv1 ? 32 : 20)) {
    const timescale = v.getUint32(mvhd.body + (mv1 ? 20 : 12))
    const units = mv1 ? v.getBigUint64(mvhd.body + 24) : BigInt(v.getUint32(mvhd.body + 16))
    // All ones is the format's "duration unknown", not a length.
    const unknown = units === (mv1 ? 0xffffffffffffffffn : 0xffffffffn)
    if (timescale > 0 && !unknown) duration = Math.round(Number(units) / timescale)
  }
  for (const trak of boxes.filter((b) => b.type === 'trak')) {
    const parts = children(v, trak.body, trak.next)
    const mdia = parts.find((b) => b.type === 'mdia')
    const hdlr = mdia && children(v, mdia.body, mdia.next).find((b) => b.type === 'hdlr')
    if (!fits(hdlr, 12) || fourcc(v, hdlr.body + 8) !== 'vide') continue
    const tkhd = parts.find((b) => b.type === 'tkhd')
    const tv1 = fits(tkhd, 84) && v.getUint8(tkhd.body) === 1
    if (!fits(tkhd, tv1 ? 96 : 84)) return null
    const matrix = tkhd.body + (tv1 ? 52 : 40)
    const width = Math.round(v.getUint32(matrix + 36) / 65536)
    const height = Math.round(v.getUint32(matrix + 40) / 65536)
    if (!width || !height) return null
    // A 90° or 270° display matrix (a = d = 0) shows the picture on its side.
    const turned = v.getInt32(matrix) === 0 && v.getInt32(matrix + 16) === 0
    return turned ? { width: height, height: width, duration } : { width, height, duration }
  }
  return null
}

/** Walk the file's top-level boxes to `moov` and parse it; null when there is none to read. */
export async function readVideoMeta(path: string): Promise<VideoMeta | null> {
  const file = Bun.file(path)
  let sawMdat = false
  for (let at = 0, n = 0; n < MAX_TOP_BOXES; n++) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer())
    // Only the header is in hand; its size is checked against the file, not the 16 bytes.
    const box = boxAt(head, 0, head.byteLength)
    if (!box) return null
    const end = box.next === head.byteLength && head.getUint32(0) === 0 ? file.size : at + box.next
    if (end > file.size) return null
    if (box.type === 'moov') {
      if (end - at > MAX_MOOV) return null
      const meta = parseMoov(new Uint8Array(await file.slice(at + box.body, end).arrayBuffer()))
      return meta && { ...meta, streamable: !sawMdat }
    }
    if (box.type === 'mdat') sawMdat = true
    at = end
  }
  return null
}
