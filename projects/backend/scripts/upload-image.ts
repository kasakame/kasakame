// Upload a cover image through POST /uploads (export a token with scripts/mint-token.ts first); prints the CID, ipfs:// URI, and gateway URL.
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

interface Upload {
  cid: string
}

const base = process.env.BASE_URL ?? 'http://localhost:3001'
const token = process.env.TOKEN
const [file] = process.argv.slice(2)

if (!token) {
  console.error('TOKEN is not set: run `export $(node --env-file=.env scripts/mint-token.ts)` first.')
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

const response = await fetch(`${base}/uploads?filename=${encodeURIComponent(basename(file))}`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
  body: await readFile(file),
})
const json = (await response.json()) as Upload
if (!response.ok) {
  console.error(`upload -> ${response.status.toString()}: ${JSON.stringify(json)}`)
  process.exit(1)
}
console.log(`CID=${json.cid}`)
console.log(`URI=ipfs://${json.cid}`)
console.log(`GATEWAY=https://green-cooperative-koi-991.mypinata.cloud/ipfs/${json.cid}`)
