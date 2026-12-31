# Changelog

The versions of `@kition/base` (`packages/base/package.json`), newest first. A kit takes the crates
by revision; the commit a version was built from has the tag `v<version>`.

## Unreleased

- `tools/engine-packs.mjs` cuts a kit's compiled engine into three packs: `core` opens and draws a document, `edit` is
  everyday editing, `rare` the rest. `record` makes the kit's list of what goes where by running its work on
  documents, with what that may reach next, and all that the kit's work script names as entries (`all`: opening,
  drawing) may ever call by name; `split` cuts by it at every build. `@kition/base/editor` shows a document
  with the first, reads the others in the background for who may edit it, and does what was asked meanwhile, saving
  included, in order, once its pack is there. What needs a pack that cannot be had is refused, and so is what a person
  writes behind a press that was refused, or behind a command on something selected, until they say anew where. A read-only document reads another pack only for
  what needs one. The engine's module starts only with a `core` of its own build, and `check-manifest.mjs` refuses a
  package that lacks a pack or has one of another build. A kit whose engine is one file works as before.
- The page reads and compiles the engine once for all its documents and hands it to their workers.
- `aroundTool(tool, own)` of `@kition/base/editor` is for an editor that puts a call of its own around the
  document's `tool`, as one that takes a lease before a key: commands and saves come after what is still to be sent
  through it, and that counts as unsaved.
- What a person types after an agent's command does not wait for the answer to it.
- `useEngineTools`' `initialTakesText` says that the first tool takes text at once: the text input, and an input
  method with it, has the keyboard from the moment the document opens. The editing keys are its own from then on, with
  Option, Cmd and Ctrl held too.
- `drawing.insert` refuses, naming it, what an object of its `kind` cannot hold: `chart` without
  `kind: "chart"` (`table` and `picture` were refused so), and `text`, `warp`, `geometry`, `fill`,
  `stroke` and `effects` of a chart, a picture or a table, each with the member that says it instead.
- `<prefix>_inspect {preview: true, target: {id}}` draws the part it names in a kit that keeps no
  current part (a page of a PDF). Its schema lists a sheet's `range` and `cell` too.
- The summary of what a call changed (`changes`) is at most 8,000 bytes, about 2,000 for one object:
  `truncated` counts the `edits`, `fields` and long `values` left out of the objects listed too.
- A file that is not there is refused with where its path starts: the workspace folder.
- A document can be read before its fonts came: the page draws the characters it needs with the fonts of its
  system, and the engine lays its text out with those shapes at the widths and the line height of its own fonts, until
  those are there (engine contract E9c: `KitDocument::interim_text` and `add_interim_glyphs`,
  `kition_fontbook::Package::want_text`, `add_interim` and `interim`). A document of such a kit is shown a fifth of
  a second after its engine is ready instead of up to three seconds; a kit without them opens as before.
  `PackagedFont` has the `head`, `hhea` and `OS/2` tables of its file and the widths of the characters up to `~`.
- While fonts are on their way no request sets a timer of no time, which a browser makes take five milliseconds:
  text typed in a note was shown after 0.7 seconds then.
- The base is a repository of its own, `KitionPkg/kition-base`, with the history it had in
  `KitionAI/kition-sdk`. A kit names it in its Git dependencies; the crates, the package and their
  contents are the same.
- On Unix, creating a workspace document from a template keeps the permissions of the file
  the kit created, including when the original package is restored after a comments error.
- The kit of websites and apps is Mockup (`kit.mockup`, `.kmockup`, tools `mockup_*`), which was
  Design: the list of published kits, the vocabulary and the templates name it so.
- The 16 published kits are the new ones: Design (`kit.design`, `.kdesign`: posters, covers and
  social posts) and Music (`kit.music`, `.kmusic`) are in the list, and Layout and Vector are not.
- A kit takes nothing of the SDK, in its manifests, its tools or its tests:
  `tools/check-kit-deps.mjs` refuses it, and each kit's Stop hook runs it. For that, the runner of
  the eval cases (`tools/eval-cases.mjs`) is here now, and the vocabulary check reads the commands
  of a kit from the kit's own engine (`tools/kit-catalogue.mjs`).
- The check of a packed `@kition/sdk` (`tools/smoke-sdk-package.mjs`) runs to its end again: it had lost an import that
  the check of `@kition/base` does not use.
- A host names the files no agent may have opened, with the reason (`KitManager::with_refused_files`), such as one
  that a person has to open first: a kit tool called on one that no editor has open is refused before a kit's program
  or an editor is asked. Open in an editor or not, no new file is made from one (`from`, `source`), and Motion's media
  tool takes none as a source. A file that a command's own parameter names is not asked about.
- A unified tool (`--unified`) takes what any of the server's kits takes that offers the tool, whichever kit comes
  first, and says of an argument that not every one of them takes which do.
- The files that kits share are not downloaded by way of a link in the place of the host's folder for work in progress.
  A download works in a folder it made and marked there (`.kition-work`), and deletes no other.
- `kition-kits serve` answers the calls on one document in the order they came: a save's answer comes before that of an
  edit asked for after it.
- `panelProps.onCancelNew` takes no argument (`MentioningPanelProps`).

## 0.2.2026122821

- The first version of `@kition/base`: the five libraries a kit's editor is built on (`/editor`,
  `/host`, `/dev-host`, `/protocol`, `/kdm`), under the subpaths `@kition/sdk` has them. What changed
  before is in the [changelog of the Kition SDK](https://github.com/KitionAI/kition-sdk/blob/main/CHANGELOG.md).
