/** `activity.jsonl`, what each agent received (`contracts/activity.ts`). */

import { appendFile } from 'node:fs/promises'
import type { ActivityLine } from '../domain/contracts/activity.ts'

export type Activity = {
  /** Never fails, and nobody has to wait for it. */
  write: (line: ActivityLine) => void
  /** Tries once more, and is done when the file has every line that it takes. */
  finish: () => Promise<void>
}

export function openActivity(path: string, say: (text: string) => void): Activity {
  let waiting: string[] = []
  let writing: Promise<void> = Promise.resolve()
  let hasFailed = false

  async function flush(): Promise<void> {
    const lines = waiting
    if (lines.length === 0) return
    waiting = []
    try {
      // What failed may have left half a line.
      await appendFile(path, `${hasFailed ? '\n' : ''}${lines.join('\n')}\n`)
      hasFailed = false
    } catch (error) {
      waiting = [...lines, ...waiting]
      if (!hasFailed) say(`activity.jsonl can't be written, its lines wait for the next one: ${String(error)}`)
      hasFailed = true
    }
  }

  const finish = (): Promise<void> => {
    writing = writing.then(flush)
    return writing
  }

  return {
    write(line) {
      waiting.push(JSON.stringify(line))
      void finish()
    },
    finish,
  }
}
