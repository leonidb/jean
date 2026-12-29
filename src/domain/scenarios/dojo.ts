/**
 * A dojo without a server: the composed core, a log in memory and a clock of its own.
 * A scenario is a short script over it, and everything that happens in it is recorded:
 * each call with its answer, the events, how the task stands, and every message.
 *
 *   RECORD_SCENARIOS=/some/folder bun test src/domain/scenarios
 *
 * writes the recordings there, one JSON file for each scenario.
 */

import { expect, test } from 'bun:test'
import { agents } from '../agents/index.ts'
import type { InboxAnswer, ToolName, Tools } from '../contracts/commands.ts'
import type { Announcement, Answer, CoreConfig, Done, NewEvent, Outside } from '../contracts/core.ts'
import type { SearchDoc } from '../contracts/knowledge.ts'
import type { Message } from '../contracts/messages.ts'
import type { SendCommand } from '../contracts/routing.ts'
import type { Task } from '../contracts/tasks.ts'
import {
  type AckData,
  type AgentName,
  type AgentRole,
  type KnownKind,
  type StoredEvent,
  type Time,
  taskIdFromStream,
} from '../contracts/vocabulary.ts'
import { core } from '../core/index.ts'
import { createClock, createLog, type ReplayResult, replayCheck } from '../fixture/index.ts'
import { mailbox } from '../mailbox/index.ts'
import { resolution } from '../resolution/index.ts'
import { tasks } from '../tasks/index.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** What a call takes, and what the human needs to write. */
const CALL = 5000

/** What Jean has if nobody changes it. */
const CONFIG: CoreConfig = {
  notifier: { nudgeIntervalMs: MINUTE, backoffMs: [2 * MINUTE, 5 * MINUTE, 10 * MINUTE] },
  supervisor: {
    dailyReminderMs: DAY,
    stuckAfterMs: 30 * MINUTE,
    probeTimeoutMs: 5 * MINUTE,
    senseiReminderMs: 10 * MINUTE,
    idlePingAfterMs: DAY,
  },
}

/** One thing that happened, and all that came of it. */
export type Step = {
  time: Time
  /** "builder calls hand_back", "the human writes through chat", "time passes" */
  what: string
  /** Into Jean. */
  call?: { agent?: AgentName; tool: ToolName; fields: unknown }
  /** Out of Jean, to the caller. */
  answer?: Answer & { inboxLine?: string }
  /** Which messages of the answer couldn't be told in full. */
  untold?: Done['untold']
  /** Out of Jean, to a chat or another dojo. */
  handedOver?: SendCommand
  events: StoredEvent[]
  /** What each event says to everyone it reaches, as they read it later. */
  messages: { to: AgentName; message: Message }[]
  /** Out of Jean, into a session. */
  announcements: { to: AgentName; text: string }[]
  /** The tasks that the events are about, as they stand after the step. */
  tasks: Task[]
}

type Fields<N extends ToolName> = N extends 'ack' | 'inbox' ? Tools[N] : Tools[N] | Record<string, unknown>
type Tool = Exclude<ToolName, 'infra'>

export function createDojo(start: Time = '2026-03-02T08:00:00.000Z') {
  const clock = createClock(Date.parse(start))
  const log = createLog(clock)
  let state = core.initial(CONFIG, clock.now())
  let steps: Step[] = []
  let step: Step | undefined
  const announced: (Announcement & { at: number; accepted: boolean })[] = []
  const wakes = new Map<AgentName, () => void>()
  const deaf = new Map<AgentName, () => boolean>()
  let wiki: SearchDoc[] | undefined = []
  const ahead: StoredEvent[] = []
  let consolidatedThrough = 0

  const parts = () => core.partsOf(state)
  const connected = new Set<AgentName>()

  /** A step within another one is what came of it, such as a call after an
   *  announcement, but is recorded by itself. */
  function during<T>(what: string, go: (step: Step) => T): T {
    const outer = step
    const own: Step = {
      time: new Date(clock.now()).toISOString(),
      what,
      events: [],
      messages: [],
      announcements: [],
      tasks: [],
    }
    const place = steps.push(own) - 1
    step = own
    try {
      return go(own)
    } finally {
      const ids = new Set(own.events.map(({ stream }) => taskIdFromStream(stream)))
      own.tasks = tasks.all(parts().tasks).filter(({ id }) => ids.has(id))
      if (what === 'time passes' && own.events.length + own.announcements.length === 0) steps.splice(place, 1)
      step = outer
    }
  }

  const outside = (): Outside => ({
    now: clock.now(),
    isFile: (path) => path.startsWith('/tmp/'),
    takesFiles: () => false,
    log: [...log.events(), ...ahead],
    ...(wiki && { wiki }),
    consolidatedThrough,
  })

  /** Reading changes nothing, so the recording can look into every mailbox. */
  function mail(agent: AgentName, ids?: readonly number[]): readonly Message[] {
    const given = { view: 'full', ...(ids && { ids }) }
    const done = core.run(state, { tool: 'inbox', given, caller: agent }, outside())
    if ('handOver' in done || !done.answer.ok) throw new Error(`${agent} can't read its mail`)
    return (done.answer.data as Extract<InboxAnswer, { messages: unknown }>).messages
  }

  function fold(event: StoredEvent): void {
    state = core.fold(state, event)
    step?.events.push(event)
    for (const { recipient, eventId } of mailbox.pendingPairs(parts().mailbox)) {
      if (eventId !== event.id) continue
      for (const message of mail(recipient, [eventId])) step?.messages.push({ to: recipient, message })
    }
  }
  function append(events: readonly NewEvent[]): void {
    for (const { type, stream, data } of events) fold(log.append(type, stream, data))
  }

  function announce(): void {
    const { next, announcements } = core.announce(state, clock.now())
    state = next
    const heard = announcements.filter((announcement) => {
      const accepted = deaf.get(announcement.to)?.() !== true
      state = core.announced(state, announcement, accepted)
      announced.push({ ...announcement, at: clock.now(), accepted })
      if (accepted) step?.announcements.push({ to: announcement.to, text: announcement.text })
      return accepted
    })
    for (const { to } of heard) wakes.get(to)?.()
  }

  /** A chat takes what is for it if it is connected. */
  function handOver<T>(sent: T | { handOver: SendCommand; tried: (delivered: boolean) => T }): T {
    if (typeof sent !== 'object' || sent === null || !('handOver' in sent)) return sent as T
    if (connected.has(sent.handOver.to) && step) step.handedOver = sent.handOver
    return sent.tried(connected.has(sent.handOver.to))
  }

  /** Without a name it is the human's own tooling. */
  function call<N extends Tool>(
    agent: AgentName | undefined,
    tool: N,
    fields: Fields<N>,
  ): Answer & { inboxLine?: string } {
    return during(`${agent ?? 'somebody without a name'} calls ${tool}`, (own) => {
      own.call = { ...(agent !== undefined && { agent }), tool, fields }
      if (agent !== undefined) state = core.called(state, agent, clock.now())
      const done: Done = handOver(core.run(state, { tool, given: fields, caller: agent }, outside()))
      append(done.events)
      own.answer = done.answer
      if (done.untold) own.untold = done.untold
      if (agent !== undefined) {
        const { next, inboxLine } = core.answered(state, agent, done.ids)
        state = next
        if (inboxLine !== undefined) own.answer = { ...done.answer, inboxLine }
      }
      announce()
      clock.advance(CALL)
      return own.answer
    })
  }

  const dojo = {
    /** The sensei, two workers and the human's chat, with nothing waiting for anyone.
     *  What the scenario is about starts after this. */
    open(): void {
      dojo.connect('sensei', 'sensei')
      dojo.connect('builder')
      dojo.connect('architect')
      dojo.connect('chat', 'user')
      dojo.read('sensei')
      dojo.pass(2 * MINUTE)
      steps = []
      announced.length = 0
    },

    connect(name: AgentName, role: AgentRole = 'worker'): void {
      during(`${name} connects`, () => {
        const { next, events } = core.connect(state, { name, role }, 'admit', clock.now())
        state = next
        connected.add(name)
        append(events)
        announce()
      })
    },
    disconnect(name: AgentName): void {
      during(`${name} disconnects`, () => {
        const { next, events } = core.disconnect(state, name)
        state = next
        connected.delete(name)
        append(events)
        announce()
      })
    },

    call,
    /** A call that has to work, with its text. */
    do<N extends Tool>(agent: AgentName, tool: N, fields: Fields<N>): string {
      const answer = call(agent, tool, fields)
      if (!answer.ok) throw new Error(`${agent}, ${tool}: ${answer.text}`)
      return answer.text ?? ''
    },
    /** Reads everything that waits for an agent and acknowledges it. */
    read(agent: AgentName): readonly Message[] {
      const answer = call(agent, 'inbox', { view: 'full' })
      const { messages } = (answer.ok ? answer.data : {}) as Extract<InboxAnswer, { messages: unknown }>
      if (messages.length > 0) call(agent, 'ack', { messages: messages.map(({ id, code }) => ({ id, code })) })
      return messages
    },
    /** The human writes in the chat. */
    write(text: string, to: AgentName = 'sensei', from: AgentName = 'chat'): void {
      during(`the human writes through ${from}`, () => {
        const sentAt = new Date(clock.now()).toISOString()
        append(handOver(core.send(state, { from, to, text, sentAt })).events)
        announce()
        clock.advance(CALL)
      })
    },
    /** What only the shell writes, such as the librarian's report. */
    record(what: string, event: NewEvent): void {
      during(what, () => {
        append([event])
        announce()
      })
    },
    /** An event as an older Jean wrote it. */
    recordOld(type: string, stream: string, data: unknown): void {
      fold(log.appendOld(type, stream, data))
    },
    /** An event that is in the log's file, but that Jean hasn't folded yet. */
    writeAhead({ type, stream, data }: NewEvent): void {
      ahead.push({ id: log.events().length + 1, ts: new Date(clock.now()).toISOString(), type, stream, data })
    },
    /** The librarian took everything so far into this page. */
    consolidate(page: SearchDoc): void {
      wiki?.push(page)
      consolidatedThrough = core.after(state)
    },

    /** The wiki's folder can't be read any more. */
    loseWiki(): void {
      wiki = undefined
    },
    /** The server starts again: it has the log, and nobody is connected. */
    restart(): void {
      connected.clear()
      state = log.events().reduce(core.fold, core.initial(CONFIG, clock.now()))
    },

    /** Minute by minute, as the server's own clock does. */
    pass(ms: number): void {
      for (let passed = 0; passed < ms; passed += MINUTE) {
        clock.advance(MINUTE)
        during('time passes', () => {
          append(core.supervise(state, clock.now()))
          announce()
        })
      }
    },
    /** What an agent does each time it hears that mail is waiting. */
    whenAnnounced(agent: AgentName, go: () => void): void {
      wakes.set(agent, go)
    },
    /** Whether an announcement fails to get into the agent's session. */
    whetherMissed(agent: AgentName, is: () => boolean): void {
      deaf.set(agent, is)
    },

    now: () => clock.now(),
    task(id: number): Task {
      const task = tasks.taskOf(parts().tasks, id)
      if (task === undefined) throw new Error(`there is no task ${id}`)
      return task
    },
    /** What waits for an agent, in Jean's words, without a call. */
    waitingFor: (agent: AgentName): readonly string[] => mail(agent).map(({ text }) => text),
    waitingWithCodes: (agent: AgentName) => mail(agent).map(({ id, code }) => ({ id, code })),
    events: (...kinds: KnownKind[]): readonly StoredEvent[] =>
      log.events().filter(({ type }) => kinds.length === 0 || kinds.some((kind) => kind === type)),
    announcements: (agent: AgentName) => announced.filter(({ to }) => to === agent),
    steps: (): readonly Step[] => steps,

    /**
     * Holds in every scenario: the log alone gives the same mailboxes, by a walk that
     * keeps its own books, and the same tasks and mailboxes when Jean reads it again.
     */
    check(): ReplayResult {
      let past = core.initial(CONFIG, clock.now())
      const walk = replayCheck(log.events(), {
        resolution,
        ctx: {
          get orchestrator() {
            return agents.orchestratorOf(core.partsOf(past).agents)
          },
          subscribersOf: (id) => tasks.subscribersOf(core.partsOf(past).tasks, id),
        },
        observe: (event) => {
          past = core.fold(past, event)
        },
        clearedPairsOf: ({ type, data }) => {
          const { caller, cleared = [] } = (type === 'ack' ? data : {}) as Partial<AckData>
          return caller === undefined ? [] : cleared.map(({ eventId }) => ({ recipient: caller, eventId }))
        },
      })
      const pairs = (found: readonly { recipient: AgentName; eventId: number }[]) =>
        found.map(({ recipient, eventId }) => `${eventId} ${recipient}`).sort()
      const now = pairs(mailbox.pendingPairs(parts().mailbox))
      expect(pairs(walk.pending)).toEqual(now)
      expect(pairs(mailbox.pendingPairs(core.partsOf(past).mailbox))).toEqual(now)
      expect(tasks.all(core.partsOf(past).tasks)).toEqual(tasks.all(parts().tasks))
      return walk
    },
  }
  return dojo
}

export type Dojo = ReturnType<typeof createDojo>

/** A test that plays a script in a dojo of its own, checks it and records it. */
export function scenario(title: string, play: (dojo: Dojo) => void): void {
  test(title, async () => {
    const dojo = createDojo()
    dojo.open()
    play(dojo)
    dojo.check()
    const folder = process.env.RECORD_SCENARIOS
    if (folder === undefined) return
    const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    await Bun.write(`${folder}/${name}.json`, JSON.stringify({ title, steps: dojo.steps() }, undefined, 2))
  })
}
