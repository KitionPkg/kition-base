# Kition Base

**What Kition's kits are built on: the engine contract, the data model, the protocols and the editor.**

A **kit** is everything one kind of document needs: an engine that opens, edits, renders and saves
it, the editor people work in, and the commands agents and programs call. The 16 kits of
[Kition](https://kition.ai) are built on this repository, each in its own. It holds what they share:

- the **engine contract** (`KitDocument`) and the **Kit Data Model**, in Rust, compiled to
  WebAssembly for the editor and to a native executable for agents and servers;
- the **editor** a kit builds its own on, and the protocol between it and a host
  ([`@kition/base`](packages/base) on npm);
- the shared types, fonts, office drawing and media crates;
- the [standards](docs/standards/README.md) every kit follows, with the tools that check them.

To put the kits in your product, or to give them to your agent, take the
[Kition SDK](https://github.com/KitionAI/kition-sdk): it is built on this repository and has the
embeds, the scripts and the `kition` command line.

## Build a kit

Implement `KitDocument` for your engine and export it with `kition_kit::export_kit_document!`. The
base gives the rest: the WebAssembly exports for the page, the headless executable, the agent tools,
and a contract check your tests run. [`examples/grid-kit`](examples/grid-kit) is the smallest
complete kit, a few hundred lines, with [its headless executable](examples/grid-kit-headless).

A kit takes the crates from this repository by commit, all of them at the same one:

```toml
[dependencies]
kition-kit = { git = "https://github.com/KitionPkg/kition-base", rev = "<commit>" }
```

Its editor takes the TypeScript libraries from npm:

```sh
npm install @kition/base @kition/tessera react react-dom
```

Start with [what a kit is made of](docs/architecture/kit-anatomy.md), then the
[engine contract](docs/platform/kits/engine.md) and [kit editors](docs/platform/kits/ui.md).

## What is here

| Import path | What |
| --- | --- |
| [`@kition/base/editor`](packages/kit-editor) | Build a kit's own editor: host connection, session, engine canvas, shared components |
| [`@kition/base/dev-host`](packages/kit-dev-host) | A development host to run a kit's editor without Kition |
| [`@kition/base/host`](packages/kit-host) | The host's side of the Kit UI protocol |
| [`@kition/base/protocol`](packages/kit-ui-protocol) | Kit UI protocol message types |
| [`@kition/base/kdm`](packages/kdm) | The Kit Data Model, read-only: a kit document's typed objects as its engine writes them |

| Crate | What |
| --- | --- |
| [`kition-kit`](crates/kition-kit) | The `KitDocument` contract, WebAssembly exports, and contract checks |
| [`kition-kdm`](crates/kition-kdm) | The Kit Data Model |
| [`kition-headless`](crates/kition-headless), [`kition-kit-server`](crates/kition-kit-server) | Serve a `KitDocument` headless over the Kit Process Protocol |
| [`kition-kits`](crates/kition-kits) | Kits as agent tools: drafts, guarded writes, the MCP server |
| [`kition-kit-host`](crates/kition-kit-host), [`kition-kit-process-protocol`](crates/kition-kit-process-protocol) | Launch kit processes and speak their protocol |
| [`kition-document-store`](crates/kition-document-store), [`kition-package`](crates/kition-package) | A document's comments, history and attachments beside its file, and the package that carries them |
| [`kition-office-core`](crates/kition-office-core), [`kition-fontbook`](crates/kition-fontbook), [`kition-hyphenation`](crates/kition-hyphenation), [`kition-word-count`](crates/kition-word-count) | Drawing objects, charts and text effects, fonts, hyphenation, word count |
| [`kition-media-*`](crates/media) | Rust codecs, encoders, container readers and writers, audio effects and timelines, usable individually |
| [`kition-convergence`](crates/kition-convergence), [`kition-env`](crates/kition-env) | Performance suite; kits as training and evaluation environments |

## Documentation

- [Architecture](docs/architecture/README.md): the layers, what each owns, what holds everywhere.
- [Standards](docs/standards/README.md): the rules every kit follows, each with an id and its check.
- [Platform contracts](docs/platform/index.md): the engine contract, the Kit UI and Kit Process
  protocols, the Kit Data Model, capability sets and conformance levels.
- [Development](docs/development.md): the package, the shared repository files, the checks, a release.

`node tools/docs.mjs --map` lists every page with when to read it.

## Build and test

The workspace links Kition Tessera, so clone
[kition-tessera](https://github.com/KitionAI/kition-tessera) beside this repository first.

```sh
pnpm install --frozen-lockfile
cargo build -p kition-kit-mock   # kition-kits' tests launch the mock kit's executable
cargo test
pnpm typecheck
pnpm test
```

[CONTRIBUTING.md](.github/CONTRIBUTING.md) names the toolchain and the check every change passes;
[docs/quality.md](docs/quality.md) says how tests and expected results are protected.

<!-- kition-family:begin (generated by kition-base from templates/community/repositories.json, its family; edit the data there, not this text) -->
## The Kition family

Kition is the open pro suite for AI: 16 kits, editors that people and AI agents use on the same files, and the products around them ([all repositories](https://github.com/KitionAI)).

| Product | What it is | Links |
| --- | --- | --- |
| Kition Desktop | The open pro suite for AI: 16 editors and an agent in one desktop app | [GitHub](https://github.com/KitionAI/kition) · [kition.ai](https://kition.ai) |
| Kition Showcase | Sample files for every kit | [GitHub](https://github.com/KitionAI/kition-showcase) · [kition.ai/showcase](https://kition.ai/showcase) |
| Kition SDK | Put Kition's editors in your product, and give the same files to your AI agent | [GitHub](https://github.com/KitionAI/kition-sdk) · [developer.kition.ai](https://developer.kition.ai) |
| `kition` command line | Install kits on demand and run them for your agent: `npx @kition/cli` | [developer.kition.ai](https://developer.kition.ai) · [Guide](https://github.com/KitionAI/kition-sdk/blob/main/docs/sdk/cli.md) |
| Kition One | A self-hosted team workspace built on Kition's kits, with real-time co-editing; in development | [one.kition.ai](https://one.kition.ai) |
| Kit Harness Protocol (KHP) | The open protocol by which an AI agent uses a kit | [GitHub](https://github.com/kitharness/kitharness) · [kitharness.org](https://kitharness.org) |
| **Kition Base** | What Kition's kits are built on: the engine contract, the data model, the protocols and the editor | [GitHub](https://github.com/KitionPkg/kition-base) |
| Kition Tessera | The design system for kits | [GitHub](https://github.com/KitionAI/kition-tessera) · [tessera.kition.ai](https://tessera.kition.ai) |
| Kition Universe | A 3D map of the kits and what they make | [GitHub](https://github.com/KitionAI/kition-universe) · [universe.kition.ai](https://universe.kition.ai) |
| Kition Resources | The open fonts and the recordings of instruments the editors use | [GitHub](https://github.com/KitionAI/kition-resources) |

| Product line | Kits |
| --- | --- |
| Office | [Note](https://github.com/KitionAI/kition-note) · [Table](https://github.com/KitionAI/kition-table) · [Board](https://github.com/KitionAI/kition-board) · [Doc](https://github.com/KitionAI/kition-doc) · [Sheet](https://github.com/KitionAI/kition-sheet) · [Slide](https://github.com/KitionAI/kition-slide) · [PDF](https://github.com/KitionAI/kition-pdf) · [HTML](https://github.com/KitionAI/kition-html) |
| Design | [Photo](https://github.com/KitionAI/kition-photo) · [Vector](https://github.com/KitionAI/kition-vector) · [Layout](https://github.com/KitionAI/kition-layout) · [Mockup](https://github.com/KitionAI/kition-mockup) |
| Media | [Film](https://github.com/KitionAI/kition-film) · [Motion](https://github.com/KitionAI/kition-motion) |
| Engineering | [CAD](https://github.com/KitionAI/kition-cad) · [Scene](https://github.com/KitionAI/kition-scene) |
<!-- kition-family:end -->

## License

Apache-2.0; see [LICENSE](LICENSE). Every part of the base is free to use, in development and in
production, with no license key.

Portions of the media crates are derived from projects dual-licensed under MIT or Apache-2.0,
used here under the MIT License and credited in [NOTICE](NOTICE).
