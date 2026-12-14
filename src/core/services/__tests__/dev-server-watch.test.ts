import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

const settings: { devServerWatch?: Record<string, unknown> } = {}
vi.mock('../ui-config', () => ({ loadSettings: () => settings }))

import { getDevServerStatus, setDevServerNotifier } from '../dev-server-watch'

// A stand-in for Vite: modules whose imports are already rewritten to absolute paths.
const modules: Record<string, string> = {
  '/src/main.tsx': `import { a } from "/src/a.ts";\nimport "/src/b.css";\nconst lazy = () => import("/src/c.ts")`,
  '/src/a.ts': `export { b } from "/@fs/lib/b.ts"; export const a = 1`,
  '/@fs/lib/b.ts': `import "/src/a.ts"; export const b = 2`,
  '/src/c.ts': `export * from "/src/missing.ts"`
}

let server: Server

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? ''
    if (path === '/src/b.css') {
      res.writeHead(200, { 'content-type': 'text/css' })
      res.end('body {}')
      return
    }
    const code = modules[path]
    if (code === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/javascript' })
    res.end(code)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  settings.devServerWatch = {
    name: 'Test',
    port: (server.address() as AddressInfo).port,
    entry: '/src/main.tsx'
  }
})

afterAll(() => {
  server.close()
})

describe('dev-server-watch', () => {
  it('follows every import to the end and reports ready', async () => {
    setDevServerNotifier(vi.fn())
    getDevServerStatus()
    await vi.waitFor(() => expect(getDevServerStatus().phase).toBe('ready'), { timeout: 5_000 })

    const status = getDevServerStatus()
    expect(status.name).toBe('Test')
    // main, a, b.css, @fs b, c, and the missing one (a 404 still counts as done, and as failed).
    expect(status.total).toBe(6)
    expect(status.done).toBe(6)
    expect(status.failed).toBe(1)
    expect(status.finishedAt).toBeGreaterThanOrEqual(status.startedAt ?? Infinity)
  })

  it('says off when nothing answers on the port', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await vi.waitFor(() => expect(getDevServerStatus().phase).toBe('off'), { timeout: 15_000 })
  }, 20_000)
})
