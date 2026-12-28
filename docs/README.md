---
layer: map
summary: Where to start in Kition Base's documentation: the layers of pages, and how to find the one page or section a task needs.
read-when: You open this repository's docs for the first time, or you are an agent deciding what to read before a change.
deeper: architecture/README.md, standards/README.md, platform/index.md
---

# Kition Base documentation

The pages are in layers. Read down only as far as your task needs; a higher page links to the
lower ones and does not repeat them.

| Layer | Folder | What it answers | Start at |
| --- | --- | --- | --- |
| Map | `architecture/README.md` | Which layers Kition has, what each owns, what holds everywhere | [the map](architecture/README.md) |
| Standards | `standards/` | The rules every kit follows, each with an id and its check | [the index](standards/README.md) |
| Architecture | `architecture/` | Why a layer is built the way it is | [the layers](architecture/layers.md) |
| Contracts and reference | `platform/` | The exact rules, messages and shapes two implementations must agree on | [the platform index](platform/index.md) |
| Guides | [`docs/sdk/` of kition-sdk](https://github.com/KitionAI/kition-sdk/blob/main/docs/sdk/README.md) | How to embed, script, run headless and connect an agent | [the SDK guide](https://github.com/KitionAI/kition-sdk/blob/main/docs/sdk/README.md) |

This repository's own rules are [development](development.md) (the package and its release, templates, the
vocabulary gate) and [quality](quality.md) (tests and expected results).

## Find a page without reading the folder

Every page starts with a header: its layer, one sentence on what it holds, and when to read it.
The tools read those headers.

```sh
node tools/docs.mjs --map                       # every page: layer, summary, when to read it
node tools/docs.mjs --for crates/kition-kdm/src/batch.rs   # the pages for a path you are changing
node tools/docs.mjs --find anchor               # pages and headings that mention a word
node tools/docs.mjs --section platform/data-model.md # a page's headings, with line numbers
node tools/docs.mjs --section platform/sets/files.md#2-file-handles # one section only
node tools/docs.mjs --rule standards/document-data:D5   # one rule and what checks it
```

Read one section, not the page, when a page is long. A rule is stated in one page only; other
pages cite its id.

## Keep the layers

`node tools/check-docs.mjs --check` (`pnpm docs:check`) fails on a page without a header, a page
or section over its layer's length, a rule without a check, a link or anchor that does not
resolve, and a route in `routes.json` that names no page. Findings that existed when the check was
added are listed in `tools/docs-known.json`; that list only gets shorter.

When you add a page: give it a header, link it from the page one layer up, and add a line to
`routes.json` if a code path should lead to it.
