/** Everything that can be asked of the dojo's tasks, messages and knowledge (`contracts/commands.ts`). */

import type { CommandsContract } from '../contracts/commands.ts'
import { refuseSend, textFor } from './answers.ts'
import { ack, fitSearch, getTask, inbox, listTasks } from './long.ts'
import { check, toolsFor } from './tools.ts'

export const commands: CommandsContract = {
  toolsFor,
  check,
  refuseSend,
  textFor,
  listTasks,
  getTask,
  fitSearch,
  inbox,
  ack,
}
