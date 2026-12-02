import { describe, expect, it, vi } from 'vitest'
import { printTable } from './format.js'

describe('printTable', () => {
  it('pads short rows and tolerates cells beyond the headers', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    printTable('title', 'empty', ['a', 'b'], [['x'], ['x', 'y', 'z', 'w']])

    expect(log).toHaveBeenCalledWith('title:')
    expect(log).toHaveBeenCalledWith('a  b')
    expect(log).toHaveBeenCalledWith('x')
    expect(log).toHaveBeenCalledWith('x  y  z  w')
    log.mockRestore()
  })
})
