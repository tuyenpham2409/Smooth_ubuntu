// The part that runs inside Claude Code. Copy glassbar@local/claude and this file into one folder, then: claude plugin test <folder>
import { expect, mock, test } from 'claude-code/testing'
const measure = (percent: number, kinds = ['five_hour']) => ({
  context: {} as never, changed: ['rateLimits' as const],
  rateLimits: kinds.map(kind => ({ kind, percentUsed: percent, resetsAt: '2030-01-01T12:00:00.000Z' })),
})
test('the figures land in the file, and only there', async ($, on) => {
  const disk: Record<string, string> = {}, touched: string[] = []
  mock.env(on, { HOME: '/home/me' })
  on('fs.read', (_, e) => { touched.push(e.path); return (e.path in disk ? { value: disk[e.path] } : { deny: 'ENOENT' }) as never })
  on('fs.write', (_, e) => { touched.push(e.path); disk[e.path] = (e as any).text as string; return { value: undefined } as never })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  const at = '/home/me/.local/state/glassbar/claude.json'
  await ($ as any).session.measure(measure(23.5))
  expect(JSON.parse(disk[at] ?? '{}').five_hour.percent).toEqual(23.5)
  await ($ as any).session.measure(measure(20))
  expect(JSON.parse(disk[at] ?? '{}').five_hour.percent).toEqual(23.5)
  await ($ as any).session.measure(measure(31))
  expect(JSON.parse(disk[at] ?? '{}').five_hour.percent).toEqual(31)
  await ($ as any).session.measure({ ...measure(0), rateLimits: [] })
  expect(JSON.parse(disk[at] ?? '{}').five_hour.percent).toEqual(31)
  expect([...new Set(touched)]).toEqual([at])
})
