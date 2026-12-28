# @kition/kdm

The Kit Data Model (KDM) reader for TypeScript hosts and pages: it loads a document's content
(`content.json`) or a snapshot, follows the changes a kit's engine exports (the `kition-kdm` Rust
crate is the only writer), and reads the document's objects with the same answers as the crate.
An ES module with type declarations, for Node and for bundlers.

```sh
npm i @kition/sdk
```

```ts
import { parseSchema, KdmState } from '@kition/base/kdm'

const schema = parseSchema({
  kdm: 1, kit: 'kit.example', schemaVersion: 1, root: 'Page',
  types: { Page: { fields: { title: { kind: 'string' } } } },
})
const doc = KdmState.load(schema, engine.snapshot())
doc.importChanges(engine.exportChanges(doc.version().encode())) // the changes since, in order
const [page] = doc.objectsOfType('Page')
doc.get(page, 'title')
```

Documentation: https://developer.kition.ai/docs
