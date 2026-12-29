# Changelog

The versions of `@kition/base` (`packages/base/package.json`), newest first. A kit takes the crates
by revision; the commit a version was built from has the tag `v<version>`.

## Unreleased

- The base is a repository of its own, `KitionPkg/kition-base`, with the history it had in
  `KitionAI/kition-sdk`. A kit names it in its Git dependencies; the crates, the package and their
  contents are the same.
- The kit of websites and apps is Mockup (`kit.mockup`, `.kmockup`, tools `mockup_*`), which was
  Design: the list of published kits, the vocabulary and the templates name it so.

## 0.2.2026122821

- The first version of `@kition/base`: the five libraries a kit's editor is built on (`/editor`,
  `/host`, `/dev-host`, `/protocol`, `/kdm`), under the subpaths `@kition/sdk` has them. What changed
  before is in the [changelog of the Kition SDK](https://github.com/KitionAI/kition-sdk/blob/main/CHANGELOG.md).
