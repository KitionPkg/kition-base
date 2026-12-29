# Changelog

The versions of `@kition/base` (`packages/base/package.json`), newest first. A kit takes the crates
by revision; the commit a version was built from has the tag `v<version>`.

## Unreleased

- `kition_document_store::Save` takes the SHA-256 of the file the editor's state is of (`file`): when
  the write has its turn and the file holds other content, nothing is stored (`FILE_CHANGED`,
  `is_file_changed`), and a state that is stored records the content that was compared.
- `FileWrite::Save` takes the SHA-256 of what the editor read (`sha256`): the save is refused when the
  file holds other content, whatever its size and its time say, at either of the two moments where the
  version is asked: before an original is kept, and once the bytes to save are on the disk. What another
  program puts there while it is asked the second time, or later, may be replaced.
- `KdmState::undo_steps(scope)` (and `KitSession`'s) answers the numbers of every undo step, so
  that a kit with undo labels of its own follows the steps a batch of live editing makes one or
  parts.
- The host's letter shortcuts follow the keyboard layout inside a kit: `matchesShortcut` takes the
  letter the key types, else, unless the key types an ASCII sign without Alt, the letter of its
  place on a US keyboard, and any other key by the sign it types. `@kition/kit-ui-protocol` exports
  the rule as `typedLetter`.
- `KdmState::take_back_to` in live editing also takes the version read before the first change
  that waits for the server.
- Comments are read-only in `model.batch` in every kit: both comment types and every list of them,
  whatever a kit's schema declares (`COMMENT_THREAD_TYPE_JSON` and `COMMENT_TYPE_JSON` say
  `readOnly`). A batch runs the comment commands, which check who may change what, and the refusal
  names them. `check_comments` checks it (`CommentKit::describe` and `batch`).
- An agent's edit or delete of a comment with a `basis` is refused when another connection changed
  whom the comment mentions since, in a kit whose comment ids name objects of the shared type
  `Comment` with `mentions`.
- A document that took in its file or its stored comments beside changes of its own has nothing
  unsaved once those are undone and no save is under way, where what it took in can be written on
  what the file held (`SavedState::took_in_beside`, `took_in_comments`).
- The kit program a host finds for a draft's review serves reviews alone, and ends after the last one
  (`KitManager::with_review_programs`). Reviews of one file, one after another, may run in one process.
- `kition-kits-mcp drafts merge` and `drafts discard` take `--draft-version`, the version a list
  or a comparison answered: a draft that is of another version when the command checks it is refused.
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
