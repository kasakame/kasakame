import { buildApp } from './app.ts'
import { assertSessionSecret } from './auth/config.ts'

const PORT = Number(process.env.PORT ?? '3001')

assertSessionSecret()
const app = buildApp()

await app.listen({ port: PORT, host: '127.0.0.1' })
