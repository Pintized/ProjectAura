import { describe, expect, it } from 'vitest'

/*
 * Contrast guard for the design tokens (NFR-ACC-001, WCAG 2.1 AA). Parses the light, dark and
 * print token blocks from index.css and checks the pairs the components actually render.
 *
 * The test config blanks CSS imports (`css: false`, which also empties `?raw`), and the app's
 * tsconfig has no Node types, so the stylesheet is read through a dynamically named import.
 */
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, encoding: 'utf8'): string }
const nodeUrl = (await import(/* @vite-ignore */ ['node', 'url'].join(':'))) as { fileURLToPath(url: string): string }
// A variable base keeps Vite from rewriting `new URL('…', import.meta.url)` into a served asset path.
const here = import.meta.url
// fileURLToPath, not URL.pathname: on Windows the pathname is '/C:/…', which Node reads as 'C:\\C:\\…'.
const css = fs.readFileSync(nodeUrl.fileURLToPath(new URL('./index.css', here).href), 'utf8')

function block(selector: RegExp): Record<string, string> {
  const start = css.search(selector)
  if (start < 0) throw new Error(`No token block for ${selector}`)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  const out: Record<string, string> = {}
  for (const m of css.slice(open + 1, close).matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1] ?? ''] = (m[2] ?? '').trim()
  return out
}

type Rgba = [number, number, number, number]
function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(color)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])]
  throw new Error(`Unparsed color ${color}`)
}
/** Composite a (possibly translucent) color over an opaque background. */
function over(fg: Rgba, bg: Rgba): Rgba {
  const a = fg[3]
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1]
}
function luminance([r, g, b]: Rgba): number {
  const lin = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
function contrast(fg: string, bg: string): number {
  const back = parse(bg)
  const [l1, l2] = [luminance(over(parse(fg), back)), luminance(back)].sort((a, b) => b - a) as [number, number]
  return (l1 + 0.05) / (l2 + 0.05)
}

const THEMES = {
  light: block(/^:root\s*\{/m),
  dark: block(/^\[data-theme="dark"\]\s*\{/m),
}

describe.each(Object.entries(THEMES))('%s theme tokens', (_theme, t) => {
  const v = (name: string) => {
    const value = t[name]
    if (!value) throw new Error(`Missing --${name}`)
    return value
  }

  it.each(['surface', 'canvas', 'surface-2'])('form control borders are 3:1 or better against --%s (WCAG 1.4.11)', (bg) => {
    expect(contrast(v('control-border'), v(bg))).toBeGreaterThanOrEqual(3)
  })

  it('chart axis tick text (ink-3) is 4.5:1 or better on the chart surface (WCAG 1.4.3)', () => {
    expect(contrast(v('ink-3'), v('chart-surface'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('print tokens', () => {
  it('print the light control border, like the other light-on-white overrides', () => {
    const print = css.slice(css.indexOf('@media print'))
    expect(print).toMatch(new RegExp(`--control-border:\\s*${THEMES.light['control-border'] ?? 'missing'};`))
  })
})

describe('@theme mapping', () => {
  it('exposes --control-border as the border-control-border utility', () => {
    expect(css).toMatch(/--color-control-border:\s*var\(--control-border\);/)
  })
})
