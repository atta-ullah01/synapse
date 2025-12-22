export function sanitizeCssString(input, maxLength = 24) {
  const cleaned = String(input || 'Guest')
    .replace(/[\r\n\0\\"'<>]/g, '')
    .trim()
    .slice(0, maxLength)
  return cleaned || 'Guest'
}

const CURSOR_PALETTE = [
  '#FF8A4C',
  '#3B82F6',
  '#10B981',
  '#EC4899',
  '#8B5CF6',
  '#14B8A6',
]

export function getColorForClient(clientId) {
  const numericId = Math.abs(Number(clientId) || 0)
  return CURSOR_PALETTE[numericId % CURSOR_PALETTE.length]
}

export function buildRemoteCursorCss(statesMap, localClientId) {
  if (!statesMap) return ''
  const rules = []

  statesMap.forEach((state, clientId) => {
    const numericId = Number(clientId)
    if (!Number.isSafeInteger(numericId) || numericId < 0 || numericId === localClientId) {
      return
    }
    if (!state?.user) return

    const safeColor = /^#[0-9a-fA-F]{6}$/.test(state.user.color || '')
      ? state.user.color
      : getColorForClient(numericId)
    const safeName = sanitizeCssString(state.user.name)

    rules.push(
      `.yRemoteSelection-${numericId} { background-color: ${safeColor}33; }`,
      `.yRemoteSelectionHead-${numericId} { position: relative; border-left: 2px solid ${safeColor}; }`,
      `.yRemoteSelectionHead-${numericId}::after { content: "${safeName}"; position: absolute; top: -1.4em; left: -2px; background-color: ${safeColor}; color: #0F1014; font-family: Inter, sans-serif; font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: 4px; white-space: nowrap; pointer-events: none; }`,
    )
  })

  return rules.join('\n')
}
