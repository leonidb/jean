/** Where a message goes, and what is recorded of it (`contracts/routing.ts`). */

import type { RoutingContract, RoutingFacts, SendCommand } from '../contracts/routing.ts'
import { agentStream, type SendData, taskStream } from '../contracts/vocabulary.ts'
import { isReserved } from '../names.ts'

/** A live session says what the name is now. The record counts only without one. */
function hasMailbox({ liveRole, isDojoAgentEver }: RoutingFacts): boolean {
  return liveRole === undefined ? isDojoAgentEver : liveRole === 'sensei' || liveRole === 'worker'
}

function recordOf(cmd: SendCommand, { senderPeerDescription }: RoutingFacts): SendData {
  const { to, from, text, sentAt, sourceId, attachments = [] } = cmd
  return {
    agent: to,
    from,
    text,
    ...(sentAt !== undefined && { sentAt }),
    ...(sourceId !== undefined && { sourceId }),
    ...(attachments.length > 0 && { attachments: [...attachments] }),
    ...(senderPeerDescription !== undefined && { senderRole: 'peer', peerDescription: senderPeerDescription }),
  }
}

const streamFor: RoutingContract['streamFor'] = ({ from, to, taskId }, orchestrator) => {
  if (taskId !== undefined) return taskStream(taskId)
  return agentStream(to === orchestrator && !isReserved(from) ? from : to)
}

export const routing: RoutingContract = {
  streamFor,

  decideSend(cmd, facts) {
    const isFromPeer = facts.senderPeerDescription !== undefined
    const stream = streamFor(isFromPeer ? { from: cmd.from, to: cmd.to } : cmd, facts.orchestrator)
    const record = recordOf(cmd, facts)
    if (hasMailbox(facts)) return { route: 'queue', stream, data: { ...record, queued: true } }
    return {
      route: 'adapter',
      stream,
      data: (delivered) => ({ ...record, delivered }),
      undeliveredNotice: (delivered) =>
        delivered ? undefined : 'no agent or peer by that name is registered here, or it is offline',
    }
  },
}
