import { configureTestLogging } from '@kasakame/utils/testing'
import { afterEach, beforeEach } from 'vitest'
import { setSdkLogger } from './src/runtime/log.js'
import { resetChainMocks } from './src/test/chain.js'
import { resetGeneratedMocks } from './src/test/generated.js'

configureTestLogging()

beforeEach(() => {
  resetChainMocks()
  resetGeneratedMocks()
})

afterEach(() => {
  setSdkLogger(undefined)
})
