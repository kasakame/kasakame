#!/usr/bin/env node
import { run } from './app/run.js'

// WalletConnect leaves relay timers alive after transportClose; the CLI is short-lived.
const ARGV_OFFSET = 2
process.exit(await run(process.argv.slice(ARGV_OFFSET)))
