// Upload a cover image through POST /uploads (export a session cookie with scripts/mint-token.ts first); prints the CID, ipfs:// URI, and gateway URL.
import { open } from 'node:fs/promises'
import { basename, extname } from 'node:path'

const MAX_UPLOAD_BYTES = 5_242_880
// Mirrors the frontend VITE_IPFS_GATEWAY default while keeping backend independent of frontend code.
const DEFAULT_IPFS_GATEWAY = 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/'

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

interface Upload {
  cid: string
}

/**
 * Read a regular image file within the upload limit from one file handle.
 *
 * @param file Image path.
 * @returns The image bytes.
 */
async function readImage(file: string): Promise<Uint8Array<ArrayBuffer>> {
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_UPLOAD_BYTES) {
      throw new Error(`expected a regular image file of at most ${MAX_UPLOAD_BYTES.toString()} bytes`)
    }
    return new Uint8Array(await handle.readFile())
  } finally {
    await handle.close()
  }
}

const base = process.env.BASE_URL ?? 'http://localhost:3001'
const { origin } = new URL(process.env.APP_URI ?? 'http://localhost:5173')
const cookie = process.env.COOKIE
const configuredGateway = process.env.IPFS_GATEWAY?.trim() ?? ''
const gatewayBase = configuredGateway === '' ? DEFAULT_IPFS_GATEWAY : `${configuredGateway.replace(/\/+$/u, '')}/`
const [file] = process.argv.slice(2)

if (!cookie) {
  console.error('COOKIE is not set: run `export $(node --env-file=.env scripts/mint-token.ts)` first.')
  process.exit(1)
}
if (!file) {
  console.error('usage: node scripts/upload-image.ts <image>')
  process.exit(1)
}
const extension = extname(file).toLowerCase()
const contentType = IMAGE_TYPES[extension]
if (!contentType) {
  console.error(`unknown image extension "${extension}" (supported: ${Object.keys(IMAGE_TYPES).join(', ')})`)
  process.exit(1)
}
const body = await readImage(file).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})

const response = await fetch(`${base}/uploads?filename=${encodeURIComponent(basename(file))}`, {
  method: 'POST',
  headers: { cookie, origin, 'content-type': contentType },
  // codeql[js/file-access-to-http] -- intentional upload of the user-selected cover image to the configured backend.
  body,
})
const json = (await response.json()) as Upload
if (!response.ok) {
  console.error(`upload -> ${response.status.toString()}: ${JSON.stringify(json)}`)
  process.exit(1)
}
console.log(`CID=${json.cid}`)
console.log(`URI=ipfs://${json.cid}`)
console.log(`GATEWAY=${gatewayBase}${json.cid}`)
