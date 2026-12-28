# @kition/kit-ui-protocol

The Kit UI protocol, `kition-kit-ui/1`: how a host and a kit's embedded editor talk. The host
shows the editor in an iframe and hands it a `MessagePort`; every further message is JSON-RPC 2.0
over that port. This package holds the protocol's message types, the handshake checks, and
`KitPeer`, one side of the channel. An ES module with type declarations and no dependencies.
Most code uses it through `@kition/base/host` (the host's side) or `@kition/base/editor` (the kit's).

```sh
npm i @kition/sdk
```

```ts
import { isHandshake, KIT_UI_PROTOCOL, KitPeer, type KitSidePeer } from '@kition/base/protocol'

// The kit's side: announce the document, then take the port the host hands over.
const id = crypto.randomUUID()
window.addEventListener('message', (event) => {
  if (event.source !== window.parent || !isHandshake(event.data) || event.data.id !== id) return
  const peer: KitSidePeer = new KitPeer(event.ports[0], 'k')
  peer.handle('ui/initialize', ({ document, theme, locale }) => {
    openEditor(document, theme, locale) // your editor
    return { kit: { id: 'kit.example', version: '0.1.0' }, capabilities: [] }
  })
  peer.on('ui/theme', ({ theme }) => applyTheme(theme))
})
window.parent.postMessage({ kitionKitUi: 1, ready: KIT_UI_PROTOCOL, id }, '*')
```

Documentation: https://github.com/KitionPkg/kition-base/blob/main/docs/platform/reference/ui-protocol.md
