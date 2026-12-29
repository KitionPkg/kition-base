# @kition/kit-host

The host's side of the Kit UI protocol (`kition-kit-ui/1`). `mountKit` shows a kit's embedded
editor in an iframe, hands it its port, and initializes it with the document, theme, and locale.
It then serves the kit's file calls with your own handlers and returns a connection to save,
follow the file, and change the theme or language. Hosts that show kit editors use it; it is
framework-free, an ES module with type declarations for the browser.

```sh
npm i @kition/sdk
```

```ts
import { mountKit } from '@kition/base/host'

const connection = await mountKit(frame, {   // frame: the <iframe> that loads the kit's editor
  origin: location.origin,
  host: { name: 'My app', version: '1.0.0' },
  document: { path: 'Plan.md', name: 'Plan.md', bytes, version },
  theme: { colorScheme: 'light', tokens: { '--kit-primary': '#5645d4' } },
  locale: 'en-US',
  shortcuts: ['Cmd+N'],
  handlers: {
    read: ({ path }) => storage.read(path),   // { bytes, version, size }
    stamp: ({ path }) => storage.stamp(path), // { version }
    write: ({ path, bytes, expected }) => storage.write(path, bytes, expected), // { path, version }
    changed: ({ dirty }) => showUnsavedMark(dirty),
  },
})
await connection.save()
```

To offer “Show” after an export, supply `files.reveal` on a frame with file grants, or
`handlers.revealExport` on a frame that exports by path. [Host guide](https://github.com/KitionPkg/kition-base/blob/main/docs/platform/kits/host.md#show-an-exported-file-or-folder).

Documentation: https://github.com/KitionPkg/kition-base/blob/main/docs/platform/reference/ui-protocol.md
