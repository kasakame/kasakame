// Baseline for shipped builds; wallet SDKs need https/wss plus localhost transports, and styles stay inline for wallet UI.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http://localhost:* http://127.0.0.1:*",
  "font-src 'self' data:",
  "connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
  "frame-src 'self' https:",
  "worker-src 'self' blob:",
].join('; ')

/**
 * Inject the production CSP meta into the built document head.
 *
 * @param html Built HTML.
 * @returns HTML with the CSP meta.
 */
export function injectCsp(html: string): string {
  if (!html.includes('</head>')) throw new Error('index.html has no </head>')
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`
  return html.replace('</head>', `    ${meta}\n  </head>`)
}
