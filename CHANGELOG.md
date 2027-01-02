# Changelog

The versions of `@kition/base` (`packages/base/package.json`), newest first. A kit takes the crates
by revision; the commit a version was built from has the tag `v<version>`.

## Unreleased

- `kition_office_core::warp` bends text by every preset text warp of the Office formats (40, there were 22), along the
  curves ECMA-376 gives each of them, the text spread evenly by their length. `Warp` has a preset's curves in a box, and
  `Warp::set` places the letters of a whole text: stretched between two curves, or set along one as they are, each line
  in its band of a preset that has several. `warp_path` and `warp_path_adj` bend by the same curves.
- A `size` given to `<prefix>_create` as a text (`"A4"`), a number or a list is refused with the form it takes. It was dropped
  before it was checked, and the file had the size new files have.
- `kition_office_core::line_breaks` says where a line of East Asian text may end: the marks no line starts or ends with,
  and the sides of a quotation mark. A kit that has the Unicode line-break opportunities of a text adjusts them with
  `keep_marks` and `part_quotes`; one that goes from character to character asks `between`. Smart graphics use it.
- `kition_office_core::camera::Camera::seen_behind` says where a point behind a turned drawing's plane is seen, for the
  sides of a shape with depth.
- The transforms of a colour are worked out once, in `kition_office_core::display::transformed`: `tint` and
  `shade` mix it with white and black by the amount of light, so the outline a style gives a shape and the bands of a
  table style have the colours the Office formats mean, and the hue and saturation transforms turn and fade it.
- `kition_office_core::camera` says where the camera of a drawing's 3-D settings (`a:scene3d`) shows each point of the
  drawing's plane, parallel or in perspective, so a kit can draw a picture or a shape turned in space.
- `kition_office_core::smartart::shape_items` answers the items of a smart graphic each with the shape of the drawing it is
  of, so a kit can paint them with the gradients, opacity, outlines and effects their shapes and styles give.
- The text of a smart graphic goes on on the next line between East Asian characters, and `smartart::Item::Text` has `runs`:
  which parts of the line are bold, italic, underlined, struck through, raised or lowered. A pattern for `Item::Text`
  that names its members names `runs` too, or ends in `..`.
- An equation for Cambria Math where that font is missing takes the room it takes with it: its digits, operators and
  upright words have that font's widths, its letters, big operators, brackets and roots its heights, and its fractions,
  scripts, limits, matrices and lines of equations stand as far apart. `DejaVu Math TeX Gyre` is the first font asked for
  in its place, then `STIX Two Math`. `MathLayout::em` says which text size its structures are spaced by.
- The letters of an equation in a file are italic where the file doesn't say, in the names of functions too, and so are
  the Greek capitals and the nabla. Those typed in an equation are saved as upright, as they are shown.
- The space around an operator of an equation is in the size of the text it stands in, and the rows of an equation array
  without alignment marks are centred over each other.
- Normal text in an equation for Cambria Math where that font is missing (`2 m/s`, the letters of a formula set in Times
  New Roman) is as tall as its own font has it, so lines of such equations stand as close as the rest of the text; a
  superscript stands by a word as it does by a letter.
- An equation given in LaTeX keeps what it lost: the blanks of `\text{true positive}`, the lines that `\\` parts outside
  of an environment, the columns of an `array` (`{lr}` is their alignment; the letters stood in the first cell), and
  `\,` in an `\operatorname`. `\over`, `\atop`, `{\bf x}`, `{\rm x}`, `\\*`, `\\[2pt]`, `\begin{aligned}[t]` and
  `\begin{matrix*}[r]` are read too, their parts stood in the equation as signs. `math::latex::read_latex` also names what
  it did not understand, as the `%` of a comment or `x^a^b`. `to_latex` writes braces only where they say something
  (`E=mc^2`, it was `E=m{c}^{2}`) and escapes `%`, `_`, `$` in `\text`; what it writes reads back as the same equation.
  Thousands of scripts or sums in a row no longer end the program.
- What a person who may only comment writes while the host has no version of the file is told to them as not kept, and
  the document counts as unsaved until the host has one: then it is written. It was lost when the document closed, and
  nothing said so. `kdmState/liveStart` is refused while the host has not stored such comments (UI-RL1), as no live
  export has them.
- A fraction given as a guide value (`geometry: {preset: "roundRect", adjust: {adj: 0.2}}`, or a text warp's) is refused
  with the value to write (`20000`). It was answered as done and was 0 in the file, a rectangle with square corners.
- `<prefix>_run` refuses more than 50 steps, as its schema says, before anything runs.
- `<prefix>_commands` says `enabled: false` only of a command that cannot run whatever a step names (no step to undo).
  Commands that act on what a step names were marked too while nothing was selected in the editor. One the open editor
  refuses for everybody says why (`refused`: `read-only`, `not-allowed`), which `ai/commands` now answers.
- An agent's run of several steps in the open editor may edit and delete the agent's own comments. The copy that the
  steps are planned on took them for somebody else's, so the run was refused.
- The caret that an agent's unsaved run moves without an editor, as by deleting the paragraph it was in, is the agent's
  doing. The next answer said that the person had changed something, and `edit.undo` on the run's revision was refused.
- `<prefix>_create` and `<prefix>_export` take the next free name where a deleted file of that name has left a draft,
  and create says why. The new file took the old one's draft for its own. A new file is no longer taken for a deleted one
  with the same content, with its comments, as two blank files have, and a program that had a deleted file open makes a
  new one of its name; it said the file was there.
- `<prefix>_create` refuses a `size` that is not whole numbers of `width` and `height`, which it dropped, and answers a
  size the kit cannot make as `invalid-params`. kition-headless lists a kit's commands on a document of the size the kit
  gives new files, not 64 x 64, which a kit may refuse.
- `tools/engine-packs.mjs` cuts a kit's compiled engine into three packs: `core` opens and draws a document, `edit` is
  everyday editing, `rare` the rest. `record` makes the kit's list of what goes where by running its work on
  documents, with what that may reach next, and all that the kit's work script names as entries (`all`: opening,
  drawing) may ever call by name; `split` cuts by it at every build, and puts a function the list does not know, of a
  changed engine or a newer compiler, with what calls it; it refuses to cut once `core` or `edit` has grown by more
  than a tenth that way, so the list is made again. `@kition/base/editor` shows a document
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
- A host and a person arrange a kit's menus (Kit UI protocol section 9a, capability `ui-layout`): `ui.layout` lists what
  a menu, a pop-up menu or the new quick access bar holds, `ui.personal` keeps a person's `layout` and `mode` beside
  their `hide`, `ui/places` (`connection.places()`) answers the places and what they hold, a host's button may run a
  command of the kit (`add[].command`) or stand in a pop-up menu, and `menuLabels` names the menus a host adds. A person
  right-clicks an element to add it to the quick access bar or hide it, and Customize has a page for the bar.
  For a kit: `useKitActions`, `ElementButton`, `KitPopup`, `usePopupRows`, and `popups`, `modes` and a control's `command`
  in `defineKitUi`. A kit lists `ui-layout` once its menus are declared this way; `check-common` warns until then.
- **Breaking.** A host's `edit.undo` and `edit.redo` (`origin: "system"`) name whose step they take: `scope`, `"person"`
  or `"agent"`. A host's change is in no undo history, and without a `scope` they took the person's last step. They are
  refused now, in every kit, in the open editor and in the headless kit, before anything runs.
- **Breaking.** A submenu in `fileMenu`'s `own` rows is `{ menu, label?, rows }`, `menu` its English name: its id was
  made of the translated label. `host/customize` hands the host `{ hide, layout?, mode? }`, to be kept whole.
- A command that a kit draws in another menu than the engine's own is refused when the host hides or disables that menu
  (`hide: ['menu:Insert']`), on every path: it was only gone from the menu, and still ran from a ribbon, a key or an
  agent. `ui/elements` reports the command hidden or disabled by either menu. The Cut, Copy, Paste and Delete rows that a
  kit runs with its own clipboard (`clipboardItems`) are disabled when the host disables their command (#12).
- `kition_document_store::Save` takes the SHA-256 of the file the editor's state is of (`file`): when
  the write has its turn and the file holds other content, nothing is stored (`FILE_CHANGED`,
  `is_file_changed`), and a state that is stored records the content that was compared.
- A new file on a disk without hard links (FAT32, as a small memory stick has) is put in place by the system's move that
  replaces nothing, where the disk has that: a file that another program puts there at that moment stays, and the new one
  takes another name or is refused (`write_whole`, and the `create` handles of kits).
- Two people who comment at the same time on a document whose format holds no comments both keep their comments: an
  editor whose commit was refused, and whose person keeps their own version, writes the comments that others stored
  meanwhile with its own, then and at each later save. A comment that this person deleted stays deleted, and comments
  stand in the order in which they were written. The document that is open stays as it is, with its undo steps, and
  shows the others' comments when it is opened again.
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
  A merge writes the draft it checked, text and media together. An edit that an agent stores after that
  check stays in the draft, which is kept, and the answer says so. A draft of the same content that
  was made at another time, from another file or over other comments is of another version.
- `kition_office_core::encryption` reads and writes Office files that open with a password, for every Office kit:
  agile encryption, which Office 2010 and later write, and the standard one of Office 2007, which is read.
- Every preset shape of the Office formats has its own outline: gears with six and nine teeth, the funnel, the
  swoosh, the two-way ribbon and circular arrow, the up-down arrow callout, the uneven trapezoid, offline storage,
  the rising line, the corner tabs and the marks of chart points. A curved connector with one, three or
  four bends turns where the one with corners does.
- `kition_fontbook::ideograph_of_radical` names the ideograph a radical of Chinese characters looks like (U+2E80 to
  U+2FD5), with whose glyph a kit draws it.
- `kition_fontbook::is_emoji` says which signs are emoji by themselves (a rocket, a star). A kit draws the others
  that have an emoji form too (a check mark, a gear) with a font of signs, in the text's colour.
- An equation takes the signs its font lacks, and tall brackets, roots, big operators and wide accents, from a
  face the kit lends for them (`MathFonts::signs` and `sign_table`), and keeps its own letters. Bold letters are bold
  in a font without the math alphabets. Noto Sans Math, whose letters have no serifs, sets no equation by itself.
- The catalogue of the kits' fonts has five more: Noto Sans Symbols and Symbols 2, Noto Sans Math, Noto Sans Thai and
  Noto Sans Devanagari.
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
- An editor asks its host for the fonts a text is set in also while it downloads a file of the kit, and gives the
  engine each file soon after it is in: a document set in a font of the host's was a page without text until every file
  had come, and a file at hand waited for the slowest. The fonts of what is typed meanwhile are asked for then too.
  Commands that need a font the host is slow to lend wait for it once, three seconds at most, not each of them.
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
- A row of a kit's menu or pop-up menu (`MenuRow`) may name in `runs` the engine command it ends in, and is hidden and
  disabled with it, also in the quick access bar, and so may a row of its own in `fileMenu`; `tone: 'danger'` draws
  one that destroys in the danger colour. An action's `render` is told whether it is `disabled`, and its `title` is
  what the row says under the pointer. `createActionRegistry` makes an editor's `actions` for a kit's specs.
- A kit's pop-up menu (`KitPopup`) opens when the kit registers what its rows do as it opens it. It closed at once.
- A part of a pop-up menu that a kit draws whole (an action's `render`) acts on what the menu was opened on. It could
  act on what was selected before. A right click on it offers to hide it.
- `EditorFrame`'s `startCommand` starts a command in the kit's own way (a drawing's prompts) wherever it is pressed.
- `EditorFrame`'s `commandChecked` says which commands are on, and they look it wherever they are drawn: also in the
  quick access bar.
- The shared editor test arranges the context menu of a kit whose tabs are ribbons; it failed such a kit for having no
  menu.
- A command that a kit's menu shows can be put in the quick access bar also when the kit keeps its key (the frame's
  `hiddenCommands`), as an editor of records keeps Undo and Redo.

## 0.2.2026122821

- The first version of `@kition/base`: the five libraries a kit's editor is built on (`/editor`,
  `/host`, `/dev-host`, `/protocol`, `/kdm`), under the subpaths `@kition/sdk` has them. What changed
  before is in the [changelog of the Kition SDK](https://github.com/KitionAI/kition-sdk/blob/main/CHANGELOG.md).
