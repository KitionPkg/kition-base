// A kit's npm package as the checks read it: the module kition-sdk generates for a kit names its package,
// and the package is downloaded from npm (tools/check-common.mjs --published; kition-sdk's check of its kit
// registry).
import zlib from 'node:zlib'

import { fetchPackage, registries, tarballPath } from './kit-npm.mjs'

const SOURCE = /^\/\/ Kit package: (@[a-z0-9-]+\/[a-z0-9-]+)@(\S+) \(commit ([0-9a-f]{40})\)\.$/m
const REGISTER = /^export const \w+: KitDescriptor = registerKit\(\{ id: ("[^"]+"), schema: (.*) \}\)$/m

/** A kit module's package (`{ name, version, commit }`, or null when it names none) and its embedded schema text. */
export function parseModule(text) {
  const source = SOURCE.exec(text)
  const register = REGISTER.exec(text)
  if (!register) throw new Error('no registerKit({ id, schema }) line')
  return {
    source: source ? { name: source[1], version: source[2], commit: source[3] } : null,
    id: JSON.parse(register[1]),
    schema: register[2],
  }
}

/** The files of a .tgz (npm's tarball): `Map<path, Buffer>`. */
export function readTarball(bytes) {
  const tar = zlib.gunzipSync(bytes)
  const files = new Map()
  const field = (at, length) => tar.subarray(at, at + length).toString('utf8').replace(/\0.*$/s, '')
  let at = 0
  let longName = null
  while (at + 512 <= tar.length && tar[at] !== 0) {
    const size = parseInt(field(at + 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(tar[at + 156] || 48)
    const prefix = field(at + 345, 155)
    const name = longName ?? (prefix ? `${prefix}/${field(at, 100)}` : field(at, 100))
    const body = tar.subarray(at + 512, at + 512 + size)
    longName = null
    if (type === 'x') {
      const pathRecord = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'))
      if (pathRecord) longName = pathRecord[1]
    } else if (type === '0') {
      files.set(name, Buffer.from(body))
    }
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

/** The tarball of `name@version` from the first registry that serves it, checked against `integrity` (npm's own when not given). */
export async function download(name, version, integrity, fetchImpl = globalThis.fetch) {
  const list = registries()
  if (!integrity) {
    for (const registry of list) {
      try {
        const response = await fetchImpl(`${registry}${name.replace('/', '%2f')}/${version}`)
        if (!response.ok) continue
        integrity = (await response.json()).dist?.integrity
        if (integrity) break
      } catch {
        // the next registry
      }
    }
    if (!integrity) throw new Error(`no registry of ${list.join(', ')} serves ${name}@${version} (${tarballPath(name, version)})`)
  }
  return fetchPackage(list, name, version, integrity, fetchImpl)
}
