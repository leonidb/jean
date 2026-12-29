/** The sessions without a socket, the bridge and other dojos, and what a headless run needs
 *  from this computer. */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AgentRole, HeadlessCompletedData, WikiConsolidatedData } from '../domain/contracts/vocabulary.ts'
import { type Bridge, type BridgeHealth, selectBridge } from '../infra/bridge.ts'
import type { JeanConfig } from '../infra/config.ts'
import { commitConsolidation, probeAnthropicAPI, recoverWikiLayout, spawnHeadless } from '../infra/librarian.ts'
import { createPeerDeliver, type Peer } from '../infra/peers.ts'
import { consolidatorPaths, discardDraftPlan, type HeadlessPorts } from './headless.ts'
import type { AdapterHandle } from './server.ts'

export type BridgeStatus = { configured: false } | ({ configured: true; kind: string; target: string } & BridgeHealth)

export type Hosting = {
  bridgeStatus: () => BridgeStatus
  /** Undefined for whoever isn't the bridge. Another session with the role `user` isn't. */
  transportFor: (agent: string) => BridgeHealth | undefined
  /** Returns once it is connected, which can take long or never happen. */
  start: () => Promise<void>
}

/** Gives every other dojo in `peers` its session. */
export function attachPeers(
  handle: AdapterHandle,
  peers: Record<string, Peer>,
  log: (line: string) => void,
  myIdentity: string,
): void {
  for (const [name, peer] of Object.entries(peers)) {
    const send = createPeerDeliver({
      peer,
      myIdentity,
      onUndelivered: (sender, reason) => {
        handle
          .notify(sender, `Your message to ${name} didn't arrive: ${reason}`)
          .catch((error) => log(`[jean:new] ${sender} doesn't know that ${name} got nothing: ${String(error)}\n`))
      },
    })
    try {
      // The number of a task isn't passed on: there it is another task.
      handle.attachSurface({
        name,
        role: 'peer',
        sessionId: `peer:${name}`,
        deliver: (frame) => frame.type === 'deliver' && send({ from: frame.from, text: frame.text }),
      })
      log(`[jean:new] peer attached: ${name}\n`)
    } catch (error) {
      log(`[jean:new] peer ${name} not attached: ${String(error)}\n`)
    }
  }
}

/** The bridge that the config names. `bridge`: another one, for tests. */
export function createHosting(
  handle: AdapterHandle,
  config: JeanConfig,
  dataDir: string,
  log: (line: string) => void,
  bridge: Bridge | null = selectBridge(config),
): Hosting {
  /** Only the bridge knows it: a chat's title. */
  let attachedAs: string | undefined

  return {
    bridgeStatus: () =>
      bridge === null
        ? { configured: false }
        : { configured: true, kind: bridge.kind, target: bridge.target, ...bridge.health() },

    transportFor: (agent) => (agent === attachedAs ? bridge?.health() : undefined),

    async start() {
      await bridge?.start({
        register(name, send) {
          handle.attachSurface({
            name,
            role: 'user',
            sessionId: `bridge:${bridge.kind}`,
            takesFiles: bridge.takesFiles,
            deliver: (frame) =>
              frame.type === 'deliver' &&
              send({ from: frame.from, text: frame.text, ...(frame.files && { attachments: [...frame.files] }) }),
          })
          attachedAs = name
          log(`[jean:new] bridge attached: ${name} (${bridge.kind})\n`)
        },

        onInbound(name, text, { sentAt, sourceId } = {}) {
          const meta = {
            ...(sentAt !== undefined && { sentAt: new Date(sentAt).toISOString() }),
            ...(sourceId !== undefined && { sourceId }),
          }
          handle
            .postInbound(name, text, meta)
            .catch((error) => log(`[jean:new] a message from ${name} isn't recorded: ${String(error)}\n`))
        },

        saveAttachment(data, filename) {
          const dir = resolve(dataDir, 'inbox')
          mkdirSync(dir, { recursive: true })
          const path = resolve(dir, `${Date.now()}-${filename.replace(/[^\w.-]/g, '_')}`)
          writeFileSync(path, data)
          return path
        },
      })
    },
  }
}

/** What `runHeadless` needs, with `src/infra/librarian.ts` for the processes and the wiki. */
export function headlessPorts(args: {
  dataDir: string
  now: () => number
  log: (line: string) => void
  record: (data: HeadlessCompletedData) => Promise<unknown>
  recordConsolidated: (data: WikiConsolidatedData) => Promise<unknown>
}): HeadlessPorts {
  const dojoRoot = resolve(args.dataDir, '..')
  return {
    now: args.now,
    log: args.log,
    record: args.record,

    async spawn(spec) {
      try {
        const result = await spawnHeadless({
          dojoRoot,
          role: spec.role as AgentRole,
          prompt: spec.prompt,
          ...(spec.model !== undefined && { model: spec.model }),
          streamSinkPath: spec.streamSinkPath,
          timeoutMs: spec.timeoutMs,
          // Without it the process would go on writing after the server has stopped.
          ...(spec.signal !== undefined && { signal: spec.signal }),
        })
        return {
          kind: 'ran',
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          stderr: result.stderr,
          ...(result.parsed !== undefined && { parsed: result.parsed }),
        }
      } catch (err) {
        // No folder for the role, or no `claude`.
        return { kind: 'spawn-failed', message: String(err) }
      }
    },

    probe: () => probeAnthropicAPI(),

    async prepare() {
      try {
        const recovered = recoverWikiLayout(dojoRoot)
        if (recovered.recovered !== 'none') args.log(`[jean:new] wiki layout recovered (${recovered.recovered})\n`)
        return { ok: true }
      } catch (err) {
        return { ok: false, message: `wiki layout recovery failed: ${String(err)}` }
      }
    },

    async commit() {
      const result = await commitConsolidation({ dojoRoot, recordEvent: args.recordConsolidated })
      args.log(
        `[jean:new] consolidation committed — swapped=${result.swapped} pages=${result.pageCount} anomalies=${result.emitted.anomalies?.length ?? 0}\n`,
      )
    },

    discardDraft: () => discardDraftPlan(args.dataDir),

    // A draft that ends well but leaves no plan has failed.
    postCheck: (phaseTag) => (phaseTag === 'draft' ? existsSync(consolidatorPaths(args.dataDir).planPath) : undefined),

    wait: (ms) => Bun.sleep(ms),
  }
}
