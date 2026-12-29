# Jean — Design Decisions & Alternatives

Record of design choices, with alternatives considered and reasons for rejection.

## 1. Communication: Channels vs alternatives

**Chosen: Claude Code channels**

Alternatives considered:
- **File-based inbox (agent teams pattern)**: Proven, no dependencies. Rejected because: requires agent to poll (agent becomes Jean-aware), it's the old pattern being superseded by channels.
- **tmux send-keys**: Types text into the agent's terminal. Rejected because: requires tmux as hard dependency, fragile, not a proper communication protocol.
- **MCP tools**: Agent calls an MCP tool to check for work. Rejected because: agent must actively call it (not push-based), agent becomes Jean-aware.
- **stdin streaming** (`--input-format stream-json`): Rejected because: headless mode only, can't inject into interactive sessions.

Why channels won: Push-based, agent stays vanilla Claude, bi-directional, wakes idle sessions, officially supported path.

## 2. Orchestrator: Claude session vs dumb service

**Chosen: Claude session (intelligent orchestrator)**

Alternatives considered:
- **Dumb service (deterministic, no LLM)**: Routes messages by rules, manages state. Was the original design. Rejected because: interpreting agent responses ("am I done or stuck?") requires intelligence. Deciding what to do next requires judgment.
- **No orchestrator (direct dispatch)**: User sends tasks directly to agents. Rejected because: no central state management, no flow coordination, no intelligent routing.

Why Claude session won: Needs to interpret agent state, apply playbook logic, make decisions, talk to human. These are LLM tasks. The deterministic parts (channel wiring, board persistence) live in the infrastructure layer underneath.

## 3. Agent communication: Active vs passive

> **Superseded** by [the core redesign](#25-the-core-redesign-august-2026): see [Messaging](messaging.md) and [Tasks](tasks.md) for how this works now.

**Chosen: Passive (agent just works and stops)**

Alternatives considered:
- **Active reporting**: Agent has a `send` tool and proactively reports progress, completion, blocks. Was the original design. Rejected because: too flexible (confusing for the agent), requires nudges/instructions, over-engineered for v1.
- **Structured outbound**: Agent calls typed tools (`report_progress`, `request_transfer`). Rejected because: same over-engineering, agent needs to know when to call what.

Why passive won: Simplest model. Agent works with its skills, stops when done/stuck. Stop hook detects idle. Orchestrator pings to check. Agent replies naturally. No special protocols.

## 4. Task routing: Tags vs playbooks

**Chosen: Tags (agent capabilities) — playbooks deferred**

Original plan: Playbooks as single markdown files containing orchestrator flow + agent skill + message templates. `jean init agent` would extract the skill section and install it.

What happened: In practice, skills are installed manually per agent and work well standalone. The orchestrator (sensei) routes tasks by matching agent tags to task requirements. Communication is lightweight — sensei sends freeform task descriptions, not templated messages. The playbook parser was never built because the simpler tags + skills model proved sufficient.

Alternatives considered:
- **Playbook-based routing**: Task specifies a playbook, playbook maps to a queue/agent. Rejected because: adds indirection, sensei can make better routing decisions by looking at agent tags + availability directly.
- **Queue-based routing**: One queue = one agent. Rejected because: too rigid, doesn't handle agents with multiple capabilities.

Why tags won: Simple, declarative, flexible. Agent says "I can do code-review and investigation." Sensei matches tasks to capabilities. No parser, no extraction step, no template language.

**Update (Apr 7)**: Playbooks return, but for a different purpose. Tags still handle routing. Playbooks now define *flow logic* — how sensei manages the lifecycle of a review task vs dev task vs research task. Not "which agent handles this?" but "what does sensei do at each stage?" Lives in `.jean/playbooks/` as markdown files. See roadmap M4 and [docs/playbooks.md](playbooks.md) for the full contract and rationale.

## 5. State storage: Event sourcing (JSONL)

**Chosen: Event sourcing with JSONL backend**

All state changes are events appended to `history.jsonl`. The board and pending-events views are projections — computed by replaying events through reducers. Snapshots are taken periodically for fast startup.

Alternatives considered:
- **Direct JSON file**: Read/modify/write a board.json file. Was the original plan. Rejected because: no history, no audit trail, concurrent writes risk corruption, no way to derive different views of state.
- **SQLite**: Better concurrency (WAL mode), query flexibility. Deferred because: JSONL is simpler to debug and the `StoreBackend` interface supports swapping later.

Why event sourcing won: History comes free (every event is logged). Board state is always reconstructable. Adding new projections (like pending events) is just a new reducer — no schema migration. SSE streaming is trivial since events are the native unit.

## 6. Project root: Convention vs explicit

**Chosen: Explicit folder**

Alternatives considered:
- **`~/.jean/` global default**: Hidden directory, auto-discovered. Rejected for v1: too magical, harder to debug, conflicts with multi-project setups.
- **Inside a repo**: `.jean/` in the repo root. Rejected because: projects can span multiple repos.

Why explicit won: `jean init ~/projects/myapp` — user decides. No magic paths. Convention (`~/.jean/`) can be added later as sugar.

## 7. Agent lifecycle: Manual vs auto-start

**Chosen: Manual first, auto later**

Alternatives considered:
- **Auto-start from day one**: Orchestrator starts agents when tasks arrive. Deferred because: adds complexity (tmux management, process lifecycle), harder to debug, manual mode is simpler and proves the architecture first.

Plan: v1 is manual (user starts `claude --channels`). Auto mode (orchestrator manages agent lifecycle in tmux) is a later milestone.

## 8. UI: Fixed layout vs building blocks

**Chosen: Building blocks (user arranges)**

Alternatives considered:
- **Fixed tmux layout**: Panes for agent + board. Rejected because: too opinionated, doesn't work for everyone's monitor/window setup.
- **iTerm-specific**: Tab management via AppleScript. Rejected because: vendor lock-in, not everyone uses iTerm.

Why building blocks won: `jean peek`, `jean board` are independent commands. User arranges however they want. `jean ui` as optional preset for those who want the split-pane experience.

## 9. Name: Why "Jean"

Jean-Claude Van Damme reference. Commands like `kick` and `split` are his signature moves. The name is short, memorable, and fun without being forced. People who get the reference grin; the commands make sense even if you don't.

Full acronym: YALLA — Yet Another Lightweight Loom for Agents. "Yalla" means "let's go" in Arabic/Hebrew.

## 10. Agent discovery: Central registry vs filesystem scan

**Chosen: Filesystem scan (directory-based discovery)**

Alternatives considered:
- **Central registry file**: A JSON file listing all agents. Rejected because: drifts from reality (agent folder deleted but registry not updated), single point of failure, extra maintenance.
- **Git worktree list only**: Discover agents from `git worktree list`. Rejected because: not all agents are worktrees — sensei is a plain directory.

Why filesystem scan won: The `.jean-agent.json` file in each directory is both the identity and the discovery mechanism. Scanning subdirectories of the dojo root finds all agents, regardless of whether they're worktrees or plain dirs. Git worktree info is enrichment (adds branch info), not the primary discovery path.

## 11. Agent creation: Worktrees vs plain directories

**Chosen: Role-based defaults with overrides**

Workers default to git worktrees (they need isolated code copies). Non-workers (sensei, user) default to plain directories. Both can be overridden with `--worktree` / `--no-worktree`.

Why: Workers need to edit code without conflicting with each other. The orchestrator doesn't edit code — it manages state. Making the common case automatic while allowing overrides covers edge cases without forcing a one-size-fits-all approach.

**Superseded by decision #15** — moving to wrapper directories with worktrees for all agents.

## 12. External communication: Slack integration

**Chosen: Transport-agnostic agent registry with Slack as a `user` role agent**

The infrastructure maintains a transport-agnostic agent registry — each agent has a `deliver` function regardless of whether it's connected via WebSocket (Claude agents) or Slack (human). Slack messages arrive via `@slack/bolt` socket mode and are routed through the same event/delivery pipeline.

Why: Treating Slack as just another agent (with `user` role) means the sensei doesn't need special Slack-handling logic. It sends messages to "slack" the same way it sends to "scratch". The plumbing handles transport differences.

## 13. Project context: Dojo-level vs agent-level

**Chosen: Shared context at `.jean/context/`, sensei reads it**

Alternatives considered:
- **Per-agent context**: Each agent has its own knowledge files. Rejected because: duplication, drift, agents need project-wide context not agent-specific data.
- **Global skill with context**: A global Claude skill that loads in every session. Rejected because: confuses workers with irrelevant context (e.g. team management data in a code review agent).

Why dojo-level won: Project context belongs to the project, not to individual agents. The sensei reads context for routing and communication decisions. Workers get task descriptions that contain what they need — they don't need to browse the context themselves.

## 14. Agent workspaces: Persistent directories vs ephemeral

**Chosen (current): Persistent directories with git worktrees**

Each agent has a permanent directory (worktree for workers, plain dir for sensei). Skills, permissions, and the working directory persist across tasks.

**Alternative considered: Ephemeral workspaces with persistent roles**

Roles (skills + permissions + tags) defined in `.jean/roles/`, workspaces created per task (worktree on a task branch), destroyed when done. Agents have no cross-task state — all continuity lives in the event log, sensei, git, and `.jean/context/`.

Conceptually cleaner: an agent is really just a role stamped onto a temporary workspace. No stale files between tasks, no branch conflicts, natural scaling (spin up N agents for N tasks). Sensei stays persistent as the exception.

**Why not adopted yet**: Environment setup cost. Real projects have fragile setups (wrong Python version, missing deps, Poetry quirks). With persistent directories, you fix once. With ephemeral workspaces, you pay setup cost per task — a 5-minute dep install to answer a quick Slack question is unacceptable.

**Revisit when**: Fast, reliable workspace provisioning is solved — e.g. containerized environments, cached dependency layers, or project-specific setup scripts that work first try.

## 15. Agent directory structure: Wrapper + work subdirectory

**Chosen: Agent wrapper directory with `work/` subdirectory**

Supersedes decision #11. Every agent gets a wrapper directory that Jean owns, with a `work/` subdirectory that is a git worktree.

```
agent/
  .claude/settings.local.json   ← Jean config (permissions, hooks, MCP)
  .jean-agent.json               ← agent metadata
  work/                          ← git worktree
    CLAUDE.md                    ← repo knowledge (lazy-loaded by Claude Code)
    .claude/skills/              ← repo skills (loaded via --add-dir)
    src/...
```

**Three base assumptions:**
1. Every dojo is backed by a git repo.
2. Every agent gets a worktree in `agent/work/`.
3. `work/` is a subdirectory of the agent wrapper dir.

**Why wrapper:** Jean needs to inject config (`.claude/settings.local.json`, `.mcp.json`, hooks, permissions) into the agent's working directory. If the agent directory IS the repo worktree, Jean's config conflicts with the repo's own `.claude/` files. The wrapper separates concerns: Jean owns the wrapper, the repo owns `work/`.

**How knowledge flows:** Claude Code lazy-loads `work/CLAUDE.md` when the agent accesses files in `work/` (subdirectory CLAUDE.md convention). Repo skills in `work/.claude/skills/` are loaded via `--add-dir work`. No env vars needed for CLAUDE.md.

**Dojo-level shared skills:** Live in `.jean/.claude/skills/`, loaded via `--add-dir ../../.jean` (or equivalent path to `.jean/`). Role-specific skills live in `.jean/roles/<role>/.claude/skills/`.

**Git as artifact layer:** Agents commit results to git. Branches are referenceable from task events — sensei and other agents can inspect any branch. Branch naming strategy (per-agent, per-task, etc.) is project-specific, defined by playbooks.

**Why worktrees over clones:** Industry research (Apr 2026) showed cloud systems use VMs/containers, local systems use worktrees. Nobody uses full clones for multi-agent setups. Worktrees are lighter (shared object store), faster to create, and provide instant branch visibility. Clones sit in an awkward middle — heavier than worktrees, less isolated than containers. If isolation needs grow beyond worktrees, the upgrade path is containers.

**Launch:** `cd <agent> && claude --add-dir work --add-dir ../../.jean --add-dir ../../.jean/roles/<role> ...`

## 16. Agent tool surfaces: role-scoped MCP toolsets

**Chosen: per-role tool lists — sensei and workers get different MCP tools, not the same set.**

- Sensei: `send` + `comment` + `infra` (no `reply`).
- Worker/user: `reply` + `comment` + `infra` (GET-only, no `send`).

Prior state: both roles shared `reply`; sensei also shelled out via `Bash(curl:*)` for state changes.

Alternatives considered:
- **Keep sensei's `reply` and auto-route it**: rejected because `reply` has no recipient, so routing requires inference ("reply to who?"). Previous implementation silently recorded a fake `send` event with `delivered: true` but no actual delivery — the Slack black hole.
- **Workers get full `infra` including writes**: rejected. Workers orchestrating state changes violates the "sensei orchestrates, workers do" boundary. Workers can request changes via `reply` to the sensei.
- **Sensei uses curl, no MCP tools**: rejected. Curl hits Claude Code's sandbox heuristics ("expansion obfuscation") on JSON heredocs, blocking autonomous/triggered flows with permission prompts.

Why role-scoped MCP won: each role's available actions match its responsibilities. Send forces an explicit recipient (no more black holes). Workers get lookup without write authority. Tool schemas are role-aware at `ListTools` time — GET-only enum for workers is declared in the schema, enforced at runtime too.

**Superseded in part (December 2026):** the worker's `reply` is called `send` too ([32](#32-workers-send-and-no-rule-for-the-end-of-a-turn-december-2026)), operations on tasks have tools of their own, and a worker has no `infra` ([31](#31-tools-and-messages-on-top-of-the-events-december-2026)).

## 17. Task event tiers: `task-comment` (curated) vs `reply`/`send` (chat)

**Chosen: two distinct event types with separate `?include=` flags.**

- `task-comment` events: worker- or sensei-emitted deliberate notes. Surfaced via `?include=comments`.
- `reply` + `send` events: conversational, higher-volume. Surfaced via `?include=messages`.

Prior state: everything was `reply`/`send`; task histories mixed substantive findings with chatter.

Alternatives considered:
- **Save only explicit updates, no correspondence**: rejected. Losing diagnostic value is a one-way door — when a task goes sideways you want the full chatter available.
- **Save everything undifferentiated (prior behavior)**: rejected. Signal-to-noise was poor; the sensei had to filter.
- **Filter at read time via heuristics (length, keywords)**: rejected as fragile.

Why explicit tiering won: workers decide which tier an event belongs to at emission. Default path (`reply`) is zero-friction; deliberate path (`comment`) is explicit. Both layers are captured; the sensei reads `comments` by default and opts into `messages` for diagnostics. Maps to real-world patterns (GitHub PR comments vs status checks, Slack messages vs pinned decisions).

**Naming note:** `?include=comments` used to mean reply+send (the chat tier). That was renamed to `?include=messages`; the new `?include=comments` means curated task-comment events. Semantic swap was safe because no dojos had reconnected since the prior meaning landed.

**Superseded in part (December 2026):** `reply` is `send` too ([32](#32-workers-send-and-no-rule-for-the-end-of-a-turn-december-2026)), and `get_task` always returns the comments ([31](#31-tools-and-messages-on-top-of-the-events-december-2026)). The two tiers stand.

## 18. Reply attribution: taskId flows with the message thread

**Chosen: `ReplyMsg` carries optional `taskId`; the channel plugin attaches it from the most recent `deliver`. Agent can override explicitly.**

Prior state: server inferred `taskId` from board state — "first in-progress task assigned to this worker."

Alternatives considered:
- **Keep server-side inference** (prior behavior): rejected. Long-lived workers hold multiple in-progress tasks simultaneously; inference picks wrong whenever there's >1 candidate. Observed: replies about task 020 got stamped with task 018 because 018 was iteration-first. Task 018's history became a misleading catch-all.
- **Require agent to always specify `taskId`**: rejected as ergonomically heavy. In the common case (one deliver → one reply) the correlation is obvious.
- **Enforce single-in-progress task per worker** to eliminate ambiguity at the state layer: rejected. Constrains legitimate patterns (workers context-switching across related tasks), and state-based attribution has its own races.

Why message-thread attribution won: the `taskId` is already known at deliver time (sensei set it when dispatching). The plugin carries it forward through to the reply. Explicit override handles multi-task cases cleanly.

**Superseded on the fallback (2026-08-20, task 116):** the legacy inference is REMOVED, not awaiting rollout — a stream audit showed it was 100% guesswork in practice (workers never tag) and corrupted task records at scale. An untagged reply records to the agent's own stream; explicit `taskId` stays honored; `comment` is the durable task-writing verb.

**Superseded (December 2026):** a message names its task itself, and the plugin attaches nothing ([32](#32-workers-send-and-no-rule-for-the-end-of-a-turn-december-2026)).

## 19. Autonomous sensei wake-ups: always on; noise control at the event source

> **Superseded** by [the core redesign](#25-the-core-redesign-august-2026): see [Messaging](messaging.md) and [Tasks](tasks.md) for how this works now.

**Chosen: no config flag. Any event that enters `pending` wakes an idle sensei; any trigger targeting the sensei delivers.**

Prior iteration introduced `autoNudge: boolean` (default `false`) to suppress autonomous wake-ups, on the theory that an unreliable sensei does net damage when woken too often.

Why that was reverted (2026-04-18): with the gate off, the sensei never saw Slack inbound (`reply` from the Slack channel-agent), never saw worker join/leave (added to `pending` by decision #75), never saw trigger fires that targeted it. Every legitimate signal was also blocked. The gate had no way to distinguish "noisy" from "needed."

The actual noise source was agent-idle Stop-hook firings. Those were removed from `pending` at the reducer level (decision #21) — the noise is gone, so the gate is guarding nothing useful.

Alternatives re-examined:
- **Keep `autoNudge` but change default to `true`**: rejected. The knob still lets users re-break themselves with a config mistake; no real signal would come from leaving it off.
- **Gate per-event-type (e.g. wake on `register` but not on `reply`)**: rejected as premature. No evidence that any pending-eligible event is the wrong wake source today. If replies become noisy again, the right fix is debouncing (batch within N seconds), not a binary kill switch.

What stays: the set of events that enter `pending` is the policy. Adding an event to pending means "sensei should see this." Removing one means "diagnostic only" (the agent-idle treatment). No global override.

## 20. Task reverts: `task-reverted` event, not DAG backward edges

**Chosen: new `task-reverted` event type bypasses `canTransition`. DAG stays forward-only.**

`boardReducer` applies reverts unconditionally (no canTransition check). History shows corrections as a distinct event type, not as "another status change."

Prior state: no revert mechanism. The sensei marking `done` prematurely was sticky damage — only way back was a chain of sideways transitions that corrupted history.

Alternatives considered:
- **Widen `canTransition` to allow `done → in-progress`, `cancelled → waiting`, etc.**: rejected. Blurs the semantic of terminal states. If `done` has outgoing edges, `done` is just another status, not "this work is closed." Also loses the audit distinction between "forward progress" and "correction."
- **Generic `force-status` mechanism**: rejected as too permissive. Revert is specifically "go back to a prior state," not "set to anything."
- **Per-endpoint revert** (separate endpoints for each kind of backward transition): rejected as ceremony.

Why `task-reverted` as a distinct event won: small DAG stays comprehensible (`todo → assigned → in-progress ↔ waiting → done/cancelled`). Reverts are first-class in history (auditable). Bypassing `canTransition` is the event type's defining feature, not a special case.

**Semantics: stack-pop.** Handler rebuilds the status stack from the task's event stream and reverts to one level below current. Repeated calls unwind further. Cannot re-reach already-popped states (would be "redo," not undo).

**Superseded (December 2026):** there is no undo, since every status can be set directly ([27](#27-changing-a-status-december-2026)).

## 21. Idle events are diagnostic; `waiting` ≠ busy

> **Superseded** by [the core redesign](#25-the-core-redesign-august-2026): see [Messaging](messaging.md) and [Tasks](tasks.md) for how this works now.

**Chosen: `agent-idle` events record to history only, not to the pending bucket. `waiting` status no longer counts as busy.**

Two coupled changes:
1. Register-time `hasActiveTask` check counts only `in-progress` tasks (not `waiting`).
2. `agent-idle` removed from `pendingProjection` filter + reducer.

Prior state: `waiting` tasks blocked workers from registering idle; every Stop-hook firing entered pending (318/1134 events = 28% noise) and triggered nudges.

Alternatives considered:
- **Dedupe idle events** (transition-only recording): rejected. If idle is purely diagnostic, every Stop-hook firing IS a lifecycle event worth preserving. Dedup would save storage but lose signal.
- **Emit idle events but mark them low-priority for the sensei**: rejected as indirection — nothing downstream reads priority.
- **Keep `waiting` as busy**: rejected. `waiting` means "paused for external input" — the worker's session isn't occupied, it can take other work.

Why this won: audit of the code showed **no sensei decision reads `worker.idle`**. The real signal ("worker has something to say") flows through `reply` and `task-comment` events, which do enter pending. Demoting idle to diagnostic preserves observability (still in `/history` for retrospectives) while cutting the pending-noise that was driving 28% of nudges. `waiting` fix was a latent bug: the register handler was marking workers busy on status they weren't actively holding.

## 22. Canonical task load: `?include=comments,playbook` attaches the playbook

**Chosen: `GET /tasks/<id>?include=comments,playbook` is the default task-load call. Playbook content ships alongside task data.**

Prior state: playbooks lived behind a separate `GET /playbooks/<id>`. The sensei had to remember to fetch the playbook for any task it was working on.

Alternatives considered:
- **Auto-inject playbook on every status transition**: rejected. Couples lifecycle to IO, surprising side effects.
- **Sensei is trusted to fetch the playbook when needed**: rejected by observation. The sensei closed task 033 despite its playbook's "wait for PR merged" rule because it never re-read the playbook. No amount of skill wording fixed this reliably.
- **Skill says "always load the playbook"**: tried, ineffective. A habit the sensei has to remember vs. a field that arrives in the response.

Why attach-on-load won: if the playbook is in the same response as the conversation, there's no separate ritual to forget. `?include=comments,playbook` makes the playbook arrive with the context the sensei is already reading. Low-cost endpoint extension, high behavioral effect.

**Superseded in part (December 2026):** a task is loaded with `get_task`, which always returns the playbook and the comments ([Operations](tasks.md#operations)).

## 23. `infra` tool response: strip status prefix on success

**Chosen: on 2xx, return the raw body. On 4xx/5xx, prepend `${status} ${statusText}` and set `isError`.**

Prior state: every response wrapped as `${status} ${statusText}\n${body}`.

Alternatives considered:
- **Always envelope as JSON `{status, statusText, body}`**: rejected. Adds indirection on every call. For success responses the body IS the message; wrapping makes the agent peel off `.body` every read. Also awkward when body is non-JSON (fallback handling).
- **Never include status, rely only on `isError`**: rejected. Empty 5xx bodies or malformed 4xx would lose the status-code signal entirely. Status line has real info when body doesn't.

Why strip-on-success won: our server returns structured JSON on both paths (`{tasks: [...]}` vs `{error: "..."}`), so the body already carries everything the agent needs on 2xx. Status-line prefix adds tokens and one mental skip-past step per call. On error, the status line is kept because empty/unhelpful bodies aren't uncommon and the status carries signal the body might miss. The MCP `isError` flag still tells the agent which mode to parse in.

## 24. Multi-agent attention contract: superseded by the guarantees spec (2026-08-15)

**Chosen: the guarantees spec, now [history/2-core-redesign/spec.md](history/2-core-redesign/spec.md), is the authority on mailbox, acknowledgement, and supervision semantics.** Where an earlier entry in this log describes those mechanisms differently, the earlier entry records what was true when it was decided, and the spec records what is required now.

What changed relative to the world earlier entries describe: pending is no longer the sensei's queue but per-agent mailboxes — the set of unacknowledged (recipient, event) pairs, with acknowledgement state independent per recipient (no agent's ack can consume another's mail); ack requires the content-derived code AND that the caller is a recipient, and the clearing record names the acker; every event kind declares a resolution function for its recipients, possibly empty (an empty resolution is history, not mail); supervision probes before any verdict, reports to the sensei only (machines never message the human, per task 069), and every down-report gets a matching recovery report.

Entries this touches rather than voids: #3 (workers now actively report via `reply`/`comment` — the passive model was retired with the Events API transition), #19 ("any event that enters pending wakes an idle sensei" — the set-of-events-as-policy idea survives, but the mailbox is per-agent now and resolution functions carry the policy), #21 (agent-idle as diagnostic — unchanged, and now stated in the spec's resolution table as an empty-resolution kind).

## 25. The core redesign (August 2026)

Around August 2026 the core was rebuilt against a written specification and a design for cutting decisions out of I/O ([The core redesign](history/2-core-redesign/README.md)). What was decided, and has held since with refinements:

- **Nothing waits on an agent reporting its own state.** The Stop hook and the idle signal were retired. Liveness is read from an agent's own calls to the server, and a missed announcement is answered by repetition, not by a better signal.
- **A mailbox entry per recipient.** Each event's recipients are resolved when it is created, mail is never addressed to its author, and each recipient clears its own entry, so one agent's acknowledgement can't consume another's mail.
- **Acknowledgement by a code from a full read.** Acknowledging "everything up to N" was retired; the code is computed from the event's content and only a fetch returns it.
- **Priority decides interruption.** Human mail is announced at once, mail between agents after a quiet wait, and repeats follow a ladder that never shrinks and never stops while mail is pending. While mail is pending, the inbox line rides every response.
- **A park names its blocker.** Waiting requires `sensei`, `human` or `external`; a park can carry a time; moving a parked task between levels is its own operation. Reminders go to the sensei, and a human blocker is reminded daily, not hourly: a person doesn't answer faster for being asked more often.
- **The board stays in the sensei's hand.** A worker can park its own task on the sensei; every other move, and closing, is the sensei's.
- **Check quiet work, not quiet agents.** Only an agent holding work in progress, with no mail waiting, is asked about it after a quiet spell; mail already waiting is its own reminder. Every report that an agent is down or stuck gets a matching report when it is back.
- **Decisions in a pure core, written by two hands.** Every rule lives in a domain module with no I/O, behind an adapter that performs effects; each module's contract and its implementation are written by different hands.

See [Messaging](messaging.md) and [Tasks](tasks.md) for the design as it stands.

## 26. Who has a task (December 2026)

A task has one owner at a time, the agent it is with, or none. Before, a task was created in an agent's queue, and it also recorded which agent it was given to. When it was passed on, a finished task still looked like the worker's, and nobody was reminded of a task planned for a busy agent. What was decided:

- **Creating a task, saying whose it is and changing its status are three events.** `task-created` names no agent, `task-handed` alone sets the owner, also the first time, and `task-status` changes only the status. So an event has one effect, whatever the task's state. This replaces the queue. Rejected: working the owner out from the status, since a change of status would then change the owner too. The cost: assigning a task is a second call after creating it.
- **Owner and status never change each other.** Assigning means setting the owner, with the same events in every status, a closed one too. So the status `assigned` is gone: the owner says it already. Rejected: keeping it, since it would have to change along with the owner. The cost: planned tasks have no group of their own on the board; they are in `todo` with an owner.
- **In progress means that the owner is working on the task; in every other status the sensei looks after it.** The board goes on naming whom a parked task is with, and nobody but the sensei is reminded of it.
- **`in-progress` needs an owner, and only an agent that has connected can be one.** Any other name has no mailbox, and a typo looks just like it.
- **A task can lose its owner again, only in `todo`.** In `todo` an owner means that the task is next for that agent, so a task that goes back to the backlog has none.
- **Handing back changes the owner, not the status.** A task in progress stays in progress and is with the sensei. Rejected: parking it on the sensei, since a task the sensei can move isn't waiting; and a status of its own for finished work, which needs its own moves. The cost: the owner named on a closed task is usually the sensei, so `get_task` also names everyone who owned it before.
- **`waiting` means nobody in the dojo can go on.** A task is parked on the human or on something outside. Parking on the sensei is gone.
- **Asking isn't handing back, and a question isn't waiting.** A worker that asks keeps the task, even if it can't go on until the answer comes, or the task would move back and forth for every quick answer. Usually the sensei answers soon, and if not, the check after 30 quiet minutes asks the worker. The cost: a worker that is busy with another task meanwhile isn't asked, so there only the daily list catches a forgotten question. A task that waits for a moment would go in and out of `waiting` in the same way, so the sensei parks it only when the answer takes a while.
- **Assigning a task, putting it in progress and sending a message are separate operations.** Each does one thing. The agent hears about the owner and the status by itself, so a message is needed only when there is something to add. Rejected: giving a task as part of the message that says what to do, which couples operations that have nothing to do with each other; and reading it from any message, since a question to another agent would then take the task away. The cost: handing out a task to start at once takes two calls.
- **A worker hands back only to the sensei.** The board stays in one hand.

The four levels of entry 25 stand, and so does a park naming its blocker. What changed there: `sensei` is no longer a blocker, a worker hands its task back instead of parking it, and moving a parked task between levels is no operation of its own: the sensei parks it again.

## 27. Changing a status (December 2026)

The server used to allow only certain moves, and undo was an operation of its own that left them aside ([20](#20-task-reverts-task-reverted-event-not-dag-backward-edges)). An ordinary change such as from `todo` to `waiting` took a detour through `in-progress`, which put something into the log that never happened. What was decided:

- **An open task can go to any status, a closed one can only be opened again.** Rejected: a list of allowed moves, since a refused one was only made in two steps; and no limit at all, since something closed should be opened knowingly.
- **Only the sensei changes the status, and each time names the current one.** Naming it stops a change that rests on an outdated memory of the task, which a list of moves doesn't. Rejected: only saying in the answer what the status was, which comes after the mistake. The cost: a call can fail because of a guess, but the answer then says how the task stands.
- **There is no undo.** Every status can be set directly, so it would be a second way to do the same.

## 28. The format of events (December 2026)

`task-status` and `task-blocked` recorded the same thing: whom a task waits on, the note and the date. `task-updated` recorded two unrelated things: who has the task, and its description. What was decided, with [The event log](event-log.md) as the place that holds the format:

- **Each event records one thing.** `task-status` holds the state and the park, `task-handed` who has the task, `task-updated` what it says. The cost: an older Jean that reads a newer log doesn't know `task-handed` and names the wrong agent.
- **One event for every message.** `send` and `reply` recorded the same thing and named the sender in different fields. An older `reply` doesn't say who the sensei was, so it is read as a `send` without a recipient.
- **An event is something that is still needed after a restart, or that somebody has to hear about for certain.** An announcement is neither, and nor is an answer. What an agent received is in a file of its own, kept as long as the log: together they give the exact sequence, to look at later how agents react. Each line names the last event before it, since the time doesn't give the order. Rejected: events for it, which every start would read and nothing would use; and the server's own log, which is text for people and hard to analyze.
- **Older events are translated as they are read.** The log itself is never changed. The translation is one layer in front of everything else, so before a change to an event it is clear whether the older ones can still be translated, and code for older forms can go from the modules in time. Rejected: rewriting the log; and reading the older forms in every module that meets them. The forms the modules already read stay there for now.
- **An older event is translated from what it says itself.** Who had a task before stays empty on older events, though an earlier event often says it. Rejected for now: a translation that remembers earlier events, which nothing needs yet. New events always name the previous agent.
- **Older events are read, but no rule looks for what they left behind.** What an update leaves wrong on the board, the sensei puts right once, by hand. Rejected: rules for it, which would stay in the code for a case that no longer occurs; and a migration, which is more work than telling the sensei once.
- **A task's number is a number, without zeros in front.** As text, "012" and "12" were two different tasks to Jean, and asking for 12 found nothing.
- **A time has one form, in UTC with milliseconds.** Rejected: a number of milliseconds, which nobody can read; and keeping what a caller gave, since the same moment would then stand there in different ways. The cost: the log doesn't show the offset it was given with.
- **One format number, on every event.** Rejected: a number for each kind, which is more to keep track of; and one for the whole log, because an older Jean can write to a log after a newer one.
- **The server doesn't start on a log from a newer Jean.** Rejected: a warning, since the server would go on writing by a board it misreads, and the warning would sit in its log file. What only reads the log does warn and go on. The cost: once a new format has been written, there is no way back to an older Jean.

## 29. Who hears about a task (December 2026)

Since August 2026 the server subscribed the agents that had a task, partly by the events that moved the task and partly by events written after them. What was decided, with the rules under [Who hears about a task](tasks.md#who-hears-about-a-task):

- **Only `task-subscribed` and `task-unsubscribed` change the subscribers.** The list is a simple projection of them, and no event depends on what is written next to it. Rejected: working out who hears from the owner, since the log would then not show who heard about a task and why, and other agents couldn't be added; and the event that moves a task changing the subscribers as well, which gives one event two effects.
- **An agent that had a task stays subscribed.** When one agent designs something and another builds it, each hears what the other did, without anybody having to think of it. The sensei can unsubscribe an agent, but doesn't have to. Rejected: unsubscribing the previous owner automatically. The cost: an agent may hear about a task that no longer concerns it.
- **The sensei is an ordinary subscriber, to every task from its creation.** Rejected: hearing about every task because of its role, a rule of its own that makes no difference in a dojo with one sensei.
- **The owner can't be unsubscribed.** It would miss that the task went to someone else, and keep working on it.
- **The subscription is written before the event it is needed for,** also for a new task. A stop in between leaves somebody subscribed too much, and repeating the call puts it right. Rejected: marking events that belong together and removing unfinished groups at the start, which is more to build for the same result. The cost: the log says that the sensei is subscribed to a task just before it says that the task exists.
- **An agent that the sensei subscribes is told, one that it unsubscribes isn't.** The first would otherwise get mail about a task it doesn't know. The second has nothing to do about it.
- **Older events keep the old rule,** by their own number. Logs from before August 2026 hold no subscriptions, so by the new rule nobody would hear about their tasks.

## 30. Reminders and checks (December 2026)

Every task that waited had a reminder of its own each day, and the server kept in memory what it had asked and reported. What was decided, with the rules under [The daily list](tasks.md#the-daily-list) and [When a task goes quiet](tasks.md#when-a-task-goes-quiet):

- **One list a day for all tasks,** with every open task that nothing has happened to for a day. Rejected: one reminder for each task, which is a message for each of them every day; and a different rule for each status. The cost: the sensei can't acknowledge a single task on the list.
- **Two kinds of task are left out:** one in `todo` without an owner, which is for some day, and one that waits for a time still ahead.
- **A time has a message of its own, once, when it comes.** It can be 20 minutes away, and the list comes once a day. The status stays, since only the sensei changes it. Rejected: waiting for the next list, which can be a day late; and a one-time trigger, which has to be set separately and fires even if the task has gone on before.
- **The list holds numbers, and `list_tasks` says how the tasks stand.** Copying their state into the event would be out of date by the time it is read.
- **A quiet agent is asked once, and the sensei told five minutes later.** The question counts until the agent's next call, so nothing has to be cleared. Rejected: taking unread mail as a question that was asked, since it can be about anything. The cost: an agent that already has unread mail gets one more message.
- **The clock starts at the earliest when the newest task in progress came to the agent.** Rejected: the last call alone, by which a worker that had nothing to do would be asked about a task it got a moment ago. The cost: a worker that hangs and gets a second task is asked later.
- **What was asked and reported is read from the log.** Only the time of an agent's last call is in memory, so a restart forgets nothing else.
- **One report for a worker that hangs or is gone.** The sensei needs the same from both, and the report says which it is. A worker that was gone is back when it connects, which the sensei hears anyway.
- **Any call is an answer.** Rejected: asking for a comment as proof of progress, which would fill the record with "still working".
- **The sensei gets the same question as a worker, after 10 quiet minutes instead of 30.** It catches a task of its own that it left lying, such as one with a question to the human that was never followed up. Rejected: a reminder on the task's own clock, which would interrupt a sensei that is working on it. The cost: a sensei busy with other things isn't asked. Nobody is told if it doesn't answer; that the human watches the sensei stands.
- **A task in `todo` doesn't count as work its owner holds.** It isn't the owner's turn yet, so a worker with nothing else gets the daily ping for idle workers.

## 31. Tools and messages on top of the events (December 2026)

An agent used to get the event itself from its mailbox, and had to know what each kind means for it. The sensei changed tasks through `infra`, the general tool for the HTTP API, and put together a method, an address and a body for each call. A comment went over the WebSocket, which gives no answer, so one on a task that doesn't exist reached nobody, and its author didn't know. What was decided, with the places that describe it: [What a message says](messaging.md#what-a-message-says) and [Operations](tasks.md#operations).

- **Three layers.** The events are what the log holds and everything is computed from. On top of them, an agent acts with a tool and is told something with a message. Neither of these is stored.
- **One event, one message.** Rejected: one message for everything new about a task. An earlier message may already be waiting, or read, when the next one arrives, so it would repeat part of it.
- **A message says what happened, not how things stand.** When a task got another owner or its time came, it also names the status, and when the status changed, the owner, as they were at that moment. The log up to the event says both, so the event itself still records one thing. Rejected: naming neither, since the owner then has to work out whether to start; a guess, such as that the owner is working on it; and a text by the state at the moment of reading, which hides what happened in between, and says the same twice when two events are read together. The cost: an agent that isn't sure how a task stands has to load it.
- **Somebody else's words are in a field of their own.** Inside Jean's sentence, a long message is hard to read, and a line in it could pass for Jean's.
- **Every answer also says how much is waiting for the caller,** and how much of it is from the human. A busy agent would otherwise hear about it only when it pauses. Rejected: a sentence about each new message as well. The agent has to open every message anyway, since only there does it get the code, and whether the human wrote is in the line. The server would also have to remember what each agent has already seen.
- **An answer never stops in the middle of a message.** Rejected: cutting at a fixed length, which could hide the end of a message or the code that clears it.
- **`inbox` has two views, `summary` and `full`.** So an agent sees what is there and opens only what it takes on. Rejected: a view with only the numbers, since they come with every answer; and groups by sender or by kind of event, since the summary names the sender, and an agent doesn't know the kinds.
- **Everything an agent does with a task has its own tool.** The sensei keeps `infra` for what is rare or isn't about tasks. Rejected: one tool for tasks with the operation as a parameter, since operations that are kept apart would then differ only in an argument. The cost: more tool definitions in every agent's context.
- **A worker has no `infra`.** Workers used it almost only to load a task, list tasks and search, and each of these has its own tool now. The cost: to learn who is connected or what the log holds, a worker asks the sensei.
- **Searching has its own tool too, and always covers everything.** Agents had to put the address together themselves, and a wrong field gave an empty result, which counts as definitive. Rejected: a choice of what to search, since an empty result would then be definitive only for that part. The cost: whoever wants only the conversation has to look further down the results.
- **One list of commands for tools and HTTP.** A tool and its route give the same command, with the same fields, checks and answers. `POST /send` stays, since dojos write to each other with it, but the older routes for tasks are gone. Rejected: keeping them to refuse and name the new one, since a script that calls them is corrected once.
- **What is wrong is said.** A call with an unknown field, a wrong value or a name that doesn't exist is refused with the reason. Rejected: ignoring what isn't known, and an empty list for a name that nobody has, since the caller takes both for an answer. An acknowledgement still counts for its right codes, and names the wrong ones. The cost: a call that was nearly right has to be made again.
- **Every tool goes over HTTP.** The WebSocket only says that an agent is there and announces mail. A session with an older plugin is refused, since it would go on without hearing about its mail.
- **The domain's modules are put together once, in the domain.** The server and the scenarios that test the whole use the same piece. Rejected: putting them together in the server, since the scenarios would then need a second version and test that one.
- **One lock for changes to a task.** Otherwise two tasks created at the same moment could get the same number, and naming the current status would be no protection. Rejected: one command after another for everything, since the rest doesn't need it.
- **`get_task` always returns the comments, and the messages only when asked.** Comments are written for whoever works on the task next. The note of a worker that handed the task back is among them for the same reason.
- **`memorize` has no `scope`.** It marked a memory as about the human or about the dojo, and nothing acted on it.

## 32. Workers send, and no rule for the end of a turn (December 2026)

A worker's tool for writing to the sensei was called `reply`, and the worker had to end every turn with it. What was decided:

- **No rule for the end of a turn.** It was a soft attempt to guarantee an answer, and the server can't tell when a turn is over. The 30-minute check now covers a worker that goes quiet with a task, and `hand_back` covers the end of the work. In between, a message for every turn often repeats the comment before it. The cost: a worker that answers the sensei only in its own session, on something that is no task, goes unnoticed.
- **The worker's tool is called `send`.** It carries questions and interim results as often as answers. It has no recipient, because a worker's message always goes to the sensei; the sensei's `send` names one.
- **A message names its task itself.** The plugin used to attach the task of the last message received ([18](#18-reply-attribution-taskid-flows-with-the-message-thread)). Mail now waits in the mailbox and an announcement names no task, so there is nothing to attach.
