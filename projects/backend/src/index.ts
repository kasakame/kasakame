import { buildApp } from './app.ts'
import { assertSessionSecret, loginGenesisHash } from './auth/config.ts'

const PORT = Number(process.env.PORT ?? '3001')

assertSessionSecret()
loginGenesisHash()
const app = buildApp()

await app.listen({ port: PORT, host: '127.0.0.1' })
