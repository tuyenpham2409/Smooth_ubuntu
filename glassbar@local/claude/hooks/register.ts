// Runs inside Claude Code: whenever a limit moves by a point, the figures that Claude Code has anyway go into a small
// file, which the bar reads. Nothing else is read, and nothing leaves the machine.
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

type Limits = Record<string, { percent: number; resetsAt?: string }>

const SAME = 10 * 60 * 1000 // ms that two times of the same window may differ

const file = async ($: EngineInterface) =>
  `${(await $.env.get('XDG_STATE_HOME')) || `${await $.env.get('HOME')}/.local/state`}/glassbar/claude.json`

// Several sessions run side by side, and one that has been idle knows older figures: within a window the use only grows.
export function merge(old: Limits, limits: readonly SessionRateLimit[]): Limits {
  const merged = { ...old }
  for (const { kind, percentUsed, resetsAt } of limits) {
    const before = old[kind]
    const later = Date.parse(resetsAt ?? '') - Date.parse(before?.resetsAt ?? '')
    if (before && (later < -SAME || (Math.abs(later) <= SAME && before.percent > percentUsed))) continue
    merged[kind] = { percent: percentUsed, resetsAt }
  }
  return merged
}

export const register: Register = on => {
  on('session.measure', async ($, e, next) => {
    if (e.rateLimits.length) {
      try {
        const path = await file($)
        const text = await $.fs.read(path).catch(() => '{}')
        let old: Limits = {}
        try {
          old = JSON.parse(text)
        } catch {} // half written by another session: it is written anew
        const now = JSON.stringify(merge(old, e.rateLimits))
        if (now !== text) await $.fs.write(path, now)
      } catch {} // the bar shows the last figures then; the session must not notice
    }
    return next(e)
  })
}
