# Changelog

The versions of `@kition/base` (`packages/base/package.json`), newest first. A kit takes the crates
by revision; the commit a version was built from has the tag `v<version>`.

## Unreleased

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
- The kit of websites and apps is Mockup (`kit.mockup`, `.kmockup`, tools `mockup_*`), which was
  Design: the list of published kits, the vocabulary and the templates name it so.
- The 16 published kits are the new ones: Design (`kit.design`, `.kdesign`: posters, covers and
  social posts) and Music (`kit.music`, `.kmusic`) are in the list, and Layout and Vector are not.
- A kit takes nothing of the SDK, in its manifests, its tools or its tests:
  `tools/check-kit-deps.mjs` refuses it, and each kit's Stop hook runs it. For that, the runner of
  the eval cases (`tools/eval-cases.mjs`) is here now, and the vocabulary check reads the commands
  of a kit from the kit's own engine (`tools/kit-catalogue.mjs`).

## 0.2.2026122821

- The first version of `@kition/base`: the five libraries a kit's editor is built on (`/editor`,
  `/host`, `/dev-host`, `/protocol`, `/kdm`), under the subpaths `@kition/sdk` has them. What changed
  before is in the [changelog of the Kition SDK](https://github.com/KitionAI/kition-sdk/blob/main/CHANGELOG.md).
