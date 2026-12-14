import { describe, expect, it } from 'vitest'
import { injectCsp } from './csp'

describe('injectCsp', () => {
  it('adds the CSP meta before the head close', () => {
    const html = '<html><head><title>kasakame</title></head><body></body></html>'

    const result = injectCsp(html)

    expect(result).toContain('<meta http-equiv="Content-Security-Policy" content="default-src \'self\';')
    expect(result.indexOf('Content-Security-Policy')).toBeLessThan(result.indexOf('</head>'))
  })

  it('fails when the document has no head', () => {
    expect(() => injectCsp('<html></html>')).toThrow(/<\/head>/u)
  })
})
