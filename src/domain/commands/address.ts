/** Where a tool goes over HTTP (`contracts/commands.ts`): "GET /tasks/<id>". */

import type { ToolName } from '../contracts/commands.ts'

/** `infra` is the one that goes anywhere. */
export type ToolWithAddress = Exclude<ToolName, 'infra'>

const OWN: Partial<Record<ToolWithAddress, string>> = {
  get_task: 'GET /tasks/<id>',
  list_tasks: 'GET /tasks',
  search: 'GET /context/search',
  inbox: 'GET /inbox',
  ack: 'POST /ack',
  memorize: 'POST /context/memorize',
}

export const addressOf = (tool: ToolWithAddress): string => OWN[tool] ?? `POST /commands/${tool}`
