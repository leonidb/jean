# CLI reference

## CLI

A command that can't do what it was asked prints the reason and ends with exit code 1, so a script notices it.

### `jean dojo init [path] [--git | --git-from <repo>] [--no-librarian]`
Makes `path` (default: the current directory) a dojo: creates its `.jean/` subdirectory, where the dojo's own state lives — agents get their own directories beside it, at `<dojo>/<name>/`. `--git` gives it a fresh bare git repository at `.jean/.bare/`; `--git-from <repo>` clones an existing one bare instead. Either gives every `jean agent add` worktree something to branch from. The port is allocated automatically. `--no-librarian` skips scheduling the nightly wiki-consolidation trigger.

### `jean setup`
Registers Jean as a Claude Code MCP server, once per machine. Every dojo's agents load the same registration.

### `jean satori`
Opens an interactive setup session in the current dojo: it asks what the dojo is for, proposes a roster, writes the dojo's context and playbook stubs, and runs `jean agent add` for each agent once you approve. Setup only — it does not create the dojo, start infrastructure, or launch agents.

### `jean agent add <name> [--role sensei|worker|user] [--tags <tags...>] [--no-worktree]`
Creates an agent: a directory inside the dojo — a git worktree on branch `jean/<name>` by default — with the permissions and skills its role needs. Default role: `worker`. `--no-worktree` gives it a plain directory instead.

### `jean agent add --existing <path> [--role sensei|worker|user] [--tags <tags...>]`
Configures a directory that's already there as an agent, rather than creating one.

### `jean agent start <name>`
Launches `<name>` as a Claude Code session wired to the dojo. Requires the channel registered (`jean setup`) and the dojo's infrastructure running (`jean infra start`).

### `jean agent list`
Lists the dojo's agents.

### `jean agent tag <name> [tags...] [--remove]`
Shows an agent's tags, adds the tags given, or removes them with `--remove`. Tags name the work an agent is suited to, and the sensei routes tasks by them.

### `jean agent remove <name> [--force] [--keep]`
Removes an agent and its directory. It refuses while the agent's worktree has uncommitted changes, unless `--force` is given. `--keep` removes only Jean's configuration and keeps the directory.

### `jean send <agent> <message>`
Puts a message in an agent's mailbox, where it is announced like any other mail; an agent that is down hears about it when it connects. See [Messaging](messaging.md).

### `jean infra start` / `jean infra stop`
Starts or stops the dojo's infrastructure — the event log, the mailbox and the HTTP API behind every agent connection, `jean board` and `jean task log`. `start` binds the dojo's port (allocated at `jean dojo init`, overridable with `JEAN_PORT`) and detaches; `stop` asks it to end and waits until it has finished what it was doing. If it is still running after 10 seconds, `stop` says so and ends with an error, and leaves it alone.

### `jean board`
Lists every task, grouped by status, with its owner; a closed task shows the agent that had it last, and one that waits for a time shows the time.

### `jean task log <id>`
Shows one task's event history — created, assigned, set to another status, handed back, messages — in order. Comments are not among the event types it prints.

### `jean task set <id> <status> [--on human|external] [--note <text>] [--until <time>] [--from <status>]`
Changes a task's status. It shows how the task stands and asks before it changes anything, and if the task has changed in the meantime, nothing happens. With `--from`, which names the status the task is in now, it doesn't ask. A script needs it, since nobody can answer there. `--on`, `--note` and `--until` are for `waiting`. The time needs its offset, such as `2027-01-15T09:00:00+01:00`. See [Tasks](tasks.md#status-and-owner).

```
$ jean task set 12 in-progress
Task 12 "Faster login page" is done since 3 November, and builder owns it.
Set it to in progress? [y/N]
```
