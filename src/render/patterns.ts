// Hatch patterns for the high-contrast (print / outdoor) mode: black marks on white, no grey fills.
export type PatternKind = 'h1' | 'h2' | 'h3' | 'v' | 'dots' | 'terrain' | 'sparse';

const SPEC: Record<PatternKind, { size: number; draw: (g: CanvasRenderingContext2D, s: number) => void }> = {
  // diagonal hatching, three densities: light / medium / cross-hatch
  h1: { size: 9, draw: (g, s) => { g.lineWidth = 1; g.beginPath(); g.moveTo(-1, s + 1); g.lineTo(s + 1, -1); g.stroke(); } },
  h2: { size: 5, draw: (g, s) => { g.lineWidth = 1; g.beginPath(); g.moveTo(-1, s + 1); g.lineTo(s + 1, -1); g.stroke(); } },
  h3: { size: 4, draw: (g, s) => { g.lineWidth = 1.1; g.beginPath(); g.moveTo(-1, s + 1); g.lineTo(s + 1, -1); g.moveTo(-1, -1); g.lineTo(s + 1, s + 1); g.stroke(); } },
  v: { size: 4, draw: (g, s) => { g.lineWidth = 1.2; g.beginPath(); g.moveTo(1, 0); g.lineTo(1, s); g.stroke(); } },
  dots: { size: 5, draw: (g, s) => { g.beginPath(); g.arc(s / 2, s / 2, 1, 0, 2 * Math.PI); g.fill(); } },
  terrain: { size: 4, draw: (g, s) => { g.lineWidth = 1.6; g.beginPath(); g.moveTo(-1, s + 1); g.lineTo(s + 1, -1); g.stroke(); } },
  sparse: { size: 8, draw: (g, s) => { g.beginPath(); g.arc(s / 2, s / 2, 0.9, 0, 2 * Math.PI); g.fill(); } },
};

/** A repeating pattern in `color` on a transparent background (follows the current canvas transform). */
export function pattern(ctx: CanvasRenderingContext2D, kind: PatternKind, color = '#000'): CanvasPattern {
  const { size, draw } = SPEC[kind];
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.strokeStyle = color; g.fillStyle = color;
  draw(g, size);
  return ctx.createPattern(c, 'repeat')!;
}

/** Cloud fraction (0…1 above the threshold) -> hatch density. */
export const cloudPatternKind = (fraction: number): PatternKind => (fraction < 0.34 ? 'h1' : fraction < 0.67 ? 'h2' : 'h3');
