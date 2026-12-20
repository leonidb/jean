# docs/diagrams

The canonical layered diagram, `layers.html`; the wiki chapter's two,
`knowledge-loop.html` (the whole loop) and `knowledge-run.html` (one librarian
run); the messaging chapter's two, `message-flow.html` (one message, from send to
acknowledgement) and `announcement-ladder.html` (when an agent hears about its
mail); and the tasks chapter's two, `escalation.html` (who a task is with) and
`task-loop.html` (a worker's task and the 30-minute check). Each HTML file is
the source of truth; the PNGs are rendered from it.

## Rebuilding

```sh
export CHROME_PATH=/path/to/chrome-headless-shell
bun run export.ts "$PWD/layers.html" "$PWD" layers 1280 760
bun run export.ts "$PWD/knowledge-loop.html" "$PWD" knowledge-loop 1280 720
bun run export.ts "$PWD/knowledge-run.html" "$PWD" knowledge-run 1280 520
bun run export.ts "$PWD/message-flow.html" "$PWD" message-flow 1280 530
bun run export.ts "$PWD/announcement-ladder.html" "$PWD" announcement-ladder 1280 480
bun run export.ts "$PWD/escalation.html" "$PWD" escalation 1280 540
bun run export.ts "$PWD/task-loop.html" "$PWD" task-loop 1280 640
```

Each call writes `-light.png` and `-dark.png` at 2× device scale, one per colour
scheme.

## Why PNG and not SVG

Chrome has no HTML → SVG path. Routing through PDF and `pdftocairo -svg`
outlines every glyph — the result has zero `<text>` elements, so it buys nothing
over a raster and costs 40× the bytes. `layers.html` is the greppable, diffable
source; the PNG is the artefact.

## Embedding both themes

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="layers-dark.png">
  <img alt="Jean's four layers, each built on the one below" src="layers-light.png">
</picture>
```

Never inline SVG in a GitHub README — the sanitizer strips the element. This
`<picture>` form is the supported theme switch, and GitHub wraps it in its own
`themed-picture` element.

## A note that belongs beside the diagram, not in it

The code is flat. All eleven `src/domain` modules import their own contract and
the shared vocabulary and nothing else; composition belongs to the adapter. The
layering here is an ordering of **guarantees**, not of modules — which is the
stronger claim, because it is why a layer can be reasoned about, and tested,
alone.
