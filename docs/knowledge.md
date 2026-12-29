# Knowledge

Agents in a dojo work in parallel sessions, and each session starts with an empty context. Knowledge gives them one memory per dojo: shared by every agent, focused on the project, and kept current without a human curating it.

A dojo keeps several kinds of memory, each for a different use: the **wiki** at `.jean/context/`, which the librarian distills and every agent reads; the **event log**, with every memory, task thread and conversation with the human as it happened; **raw sources** in `.jean/raw_context/`, documents captured as they arrived; and the **workspace**, `.jean/workspace/`, for systems and records kept exactly as written. Together they are the dojo's knowledge. One search covers the wiki, the memories not yet in it, the tasks and the conversation. The wiki matters most: it is distilled knowledge about the project and the human's preferences, and it keeps improving with every run.

The wiki has its own chapter, [The wiki](wiki.md): how it is fed, distilled, read and kept true.

## Where a dojo keeps what it knows

| Store | What it holds | Written by | In the search |
|---|---|---|---|
| The wiki, `.jean/context/` | Distilled, durable knowledge: findings, conventions, decisions, pointers | the librarian | yes |
| Memories, in the event log | What agents recorded with `memorize` | any agent | until consolidated |
| Tasks | Each task's title, description and curated comments | the sensei and workers | yes |
| Conversation | What the human and the agents said through a bridge (Telegram, Slack) | the human and the agents | yes |
| Raw sources, `.jean/raw_context/` | Documents captured for the dojo to learn from | added, never changed | no, they are the librarian's input |
| Workspace, `.jean/workspace/` | Systems the sensei runs and records it wrote, kept as written | the sensei | no, only the wiki's pointers to it |

The workspace is mainly for projects whose repo is shared with other people: documents and systems you want to manage and commit explicitly, but not into the shared repo. Unlike the wiki, where the librarian decides how a fact is filed and phrased, the workspace keeps things exactly as written. Every system or document in it has a pointer in the wiki.

## Search

Left to themselves, agents read a wiki inconsistently: they open one page and miss a more relevant one, skip a page on its description, or grep the event log. An index alone doesn't fix that, since navigating it takes two reads where grep takes one, and the wiki lacks what isn't consolidated yet. Search makes the cheap path the right one: one call that ranks every source, with an empty result an agent can trust.

```
search(query="login page timeout")
```

`search` is a tool of its own, for every agent, and `GET /context/search` over HTTP takes the same fields and gives the same answer. Every search covers everything: the wiki's pages and the memories not yet consolidated, every task with its comments as one document, closed ones too, and the conversation in windows of six messages, all ranked together. It returns the best 8 results, or as many as `limit` says, and `more` is how many others there are. The corpus is read fresh on every query. `index.md` and `log.md` are left out, since they name every topic and would outrank the pages they point to.

**Ranking.** A term in a page's title or description outranks one in its headings, which outranks one in its body: the page about a topic names it up top. Among equal placements, more of the query's distinct terms ranks higher, and ties sort by id, so results are deterministic. The contract sets ranking as these properties rather than as an engine, so the scoring can change without changing what agents rely on.

**A result says where to read on.** For a page of the wiki that is the full path of its file, since every agent works in a folder of its own, and for a task its number, for `get_task`. Both have a snippet of the text around the words found, which is a pointer and not the content. A memory and the conversation can be read nowhere else, so the result has the memory, or the six messages, whole, with who wrote them and when:

```
{"results": [
  {"source": "wiki", "file": "/home/me/shop/.jean/context/login-page.md", "description": "How the login page works, and what it depends on.", "snippet": "…the session check has a timeout of 10 seconds, and the login page…"},
  {"source": "task", "taskId": 12, "title": "Faster login page", "snippet": "…the timeout wasn't the cause: the form waited for the session check…"},
  {"source": "memory", "time": "2026-03-04T10:43:02.006Z", "agent": "builder", "text": "The login page has to show its form before the session check answers.", "taskId": 12},
  {"source": "conversation", "messages": [{"time": "2026-03-02T08:11:40.000Z", "from": "human", "text": "The login page is slow on my phone."}, {"time": "2026-03-02T08:12:05.310Z", "from": "sensei", "text": "builder will look at it today."}, …]}
], "more": 4}
```

If not all of them fit into the answer, whole results are left out from the end, and `more` counts them too.

**An empty result is definitive**: no document contains any of the query's terms, as whole words. That lets an agent stop instead of grepping the raw log. So whatever would make an empty result untrue gives an error instead: a field that doesn't exist, a query of common words only, or a source that can't be read.

## Planned

- **Ranking by term density**: BM25 over page bodies, on top of the field ordering.
- **Following page reads**: searches are [recorded](event-log.md#what-an-agent-received), but an agent opens a page of the wiki as a file, which nothing records.
