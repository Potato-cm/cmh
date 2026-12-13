/** Exercise sharp/libvips from the system Node runtime, avoiding Electron's Linux glib symbol collision. */

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const runtime = process.argv[2]
assert.ok(runtime, 'Pass the filtered resources/dsh directory containing sharp')
const requireRuntime = createRequire(join(resolve(runtime), 'package.json'))
const sharp = requireRuntime('sharp')
const pixel = Buffer.from([17, 103, 231])
const png = await sharp(pixel, { raw: { width: 1, height: 1, channels: 3 } }).png().toBuffer()
const decoded = await sharp(png).raw().toBuffer({ resolveWithObject: true })
assert.equal(decoded.info.width, 1)
assert.equal(decoded.info.height, 1)
assert.equal(decoded.info.channels, 3)
assert.deepEqual(decoded.data, pixel)
console.error('runtime payload: sharp (system node)')
process.stdout.write(`${JSON.stringify({ sharp: true, runtime: process.execPath })}\n`)
