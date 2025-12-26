import { describe, expect, it } from 'vitest'
import { buildRemoteCursorCss, sanitizeCssString } from '../utils/cursorStyles'

describe('cursorStyles CSS XSS protection', () => {
  it('strips quotes, newlines, brackets, and angle brackets from usernames', () => {
    const payload = '"; }\n</style><script>alert(1)</script>'
    const escaped = sanitizeCssString(payload)
    expect(escaped).not.toContain('"')
    expect(escaped).not.toContain('<')
    expect(escaped).not.toContain('>')
    expect(escaped).not.toContain('\n')
  })

  it('ignores non-integer clientIds and skips local client', () => {
    const states = new Map([
      [1, { user: { name: 'Self', color: '#FF8A4C' } }],
      [2, { user: { name: 'Alice"\\<bad>', color: '#10B981' } }],
      ['2; } body { display:none } /*', { user: { name: 'Attacker' } }],
    ])

    const css = buildRemoteCursorCss(states, 1)
    expect(css).not.toContain('.yRemoteSelection-1')
    expect(css).not.toContain('body { display:none }')
    expect(css).toContain('.yRemoteSelectionHead-2::after')
    expect(css).toContain('content: "Alicebad"')
  })
})
