// Canvas 2D renderer for the route cross-section. No charting library.
import { FT_PER_M } from '../geo/greatcircle';
import { CAPE_CB, CAPE_TCU, convectionFlag } from '../met/cloud';
import { FL_LINES, type CrossSection } from '../met/crosssection';
import { fmtLocal, fmtUtc, fmtUtcDateTime } from '../time';
import { sunPhase } from '../met/sun';
import type { Wx } from '../met/weather';
import { isoPolylines } from './contour';
import { cloudPatternKind, pattern } from './patterns';

export type LayerKey = 'clouds' | 'iceIdx' | 'icing' | 'isotherms' | 'isotachs' | 'flLines' | 'barbs' | 'temps' | 'lcl' | 'path' | 'wind' | 'precip' | 'corridor' | 'sun' | 'sky';
export type Layers = Record<LayerKey, boolean>;
export const DEFAULT_LAYERS: Layers = { clouds: true, iceIdx: true, icing: false, isotherms: true, isotachs: true, corridor: true, sun: true, sky: false, flLines: true, barbs: true, temps: true, lcl: true, path: true, wind: true, precip: true };

const C = {
  text: '#1c2733', grid: '#d6dde5', axis: '#5b6b7b', terrain: 'rgba(120,98,70,0.85)', terrainLine: '#5c4a33',
  cloud: [86, 104, 128], zero: '#d32f2f', minus10: '#2e7d32', isotach: '#8d5a2b', corridor: '#c9a66b', fl: '#6b6b6b', lcl: '#7b1fa2', path: '#c2185b',
  tail: '#2e7d32', head: '#c62828', precip: '#2f7fd1', cape: '#e08a00', icing: '#e65100', bg: '#ffffff', barb: '#243447',
};

export interface Geometry {
  W: number; H: number;
  x0: number; x1: number; y0: number; y1: number;
  xOfD: (d: number) => number; yOfFt: (ft: number) => number;
  sampleX: number[];
}

const M = { left: 52, right: 58, top: 90, bottom: 24 + 66 + 20 + 92 + 28 };

export function chartHeight(W: number): number {
  const plotH = Math.min(440, Math.max(240, Math.round(W * 0.36)));
  return M.top + plotH + M.bottom;
}

function haloText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number) {
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(s, x, y);
  ctx.fillText(s, x, y);
}

function hatch(ctx: CanvasRenderingContext2D, color: string): CanvasPattern {
  const c = document.createElement('canvas'); c.width = c.height = 6;
  const g = c.getContext('2d')!;
  g.strokeStyle = color; g.lineWidth = 1.1; g.beginPath(); g.moveTo(-1, 7); g.lineTo(7, -1); g.stroke();
  return ctx.createPattern(c, 'repeat')!;
}

/** Sky-cover circle: filled in eighths (oktas) clockwise from the top. */
function drawSkyCover(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, pct: number, color: string = C.barb) {
  const oktas = Math.max(0, Math.min(8, Math.round((pct / 100) * 8)));
  ctx.beginPath(); ctx.arc(x, y, R, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill();
  if (oktas > 0) { ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + (2 * Math.PI * oktas) / 8); ctx.closePath(); ctx.fillStyle = color; ctx.fill(); }
  ctx.beginPath(); ctx.arc(x, y, R, 0, 2 * Math.PI); ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.stroke();
}

/**
 * Wind barb at (x, y); dirFrom in degrees (direction the wind blows FROM), speed in kt.
 * With `cloudPct` the station circle shows the model cloud cover in eighths (as on the autorouter GRAMET).
 */
export function drawBarb(ctx: CanvasRenderingContext2D, x: number, y: number, spd: number, dirFrom: number, cloudPct?: number, lw = 1.3, color: string = C.barb) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round';
  const R = cloudPct === undefined ? 0 : 3.8;
  const s5 = Math.round(spd / 5) * 5;
  if (s5 < 5) {
    if (cloudPct === undefined) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 2 * Math.PI); ctx.stroke(); }
    else { drawSkyCover(ctx, x, y, R, cloudPct, color); ctx.beginPath(); ctx.arc(x, y, R + 2.2, 0, 2 * Math.PI); ctx.stroke(); } // calm: double circle
    ctx.restore(); return;
  }
  const th = (dirFrom * Math.PI) / 180;
  const sx = Math.sin(th), sy = -Math.cos(th);   // staff direction on screen (toward where the wind comes from)
  const px = -sy, py = sx;                         // perpendicular, clockwise side (barbs go to the right of the staff)
  const L = 24, B = 9;
  ctx.beginPath(); ctx.moveTo(x + sx * R, y + sy * R); ctx.lineTo(x + sx * L, y + sy * L); ctx.stroke();
  if (cloudPct !== undefined) drawSkyCover(ctx, x, y, R, cloudPct, color);
  let rem = s5, pos = L;
  const at = (a: number) => [x + sx * a, y + sy * a] as const;
  while (rem >= 50) {
    const [ax, ay] = at(pos), [bx, by] = at(pos - 4.5);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + px * B, ay + py * B); ctx.lineTo(bx, by); ctx.closePath(); ctx.fill();
    pos -= 5.5; rem -= 50;
  }
  while (rem >= 10) {
    const [ax, ay] = at(pos);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + px * B + sx * 2.5, ay + py * B + sy * 2.5); ctx.stroke();
    pos -= 3.6; rem -= 10;
  }
  if (rem >= 5) {
    if (pos === L) pos -= 3.6;
    const [ax, ay] = at(pos);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + px * B * 0.5 + sx * 1.2, ay + py * B * 0.5 + sy * 1.2); ctx.stroke();
  }
  ctx.restore();
}

/** Weather symbol from the model weather code. */
function drawWx(ctx: CanvasRenderingContext2D, x: number, y: number, wx: Wx, mono = false) {
  ctx.save();
  const col = mono ? '#000' : wx.freezing ? C.head : wx.kind === 'thunder' ? C.cape : wx.kind === 'snow' || wx.kind === 'snowshowers' ? '#455a64' : wx.kind === 'fog' ? '#78909c' : C.precip;
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  const line = (x1: number, y1: number, x2: number, y2: number) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  const tri = () => { ctx.beginPath(); ctx.moveTo(x - 3.5, y - 9); ctx.lineTo(x + 3.5, y - 9); ctx.lineTo(x, y - 4); ctx.closePath(); ctx.stroke(); };
  switch (wx.kind) {
    case 'rain': case 'showers': line(x - 3, y - 4, x - 4.5, y + 4); line(x + 2, y - 4, x + 0.5, y + 4); if (wx.kind === 'showers') tri(); break;
    case 'drizzle': for (const dx of [-3, 3]) { ctx.beginPath(); ctx.arc(x + dx, y, 1.6, 0, 2 * Math.PI); ctx.fill(); } break;
    case 'snow': case 'snowshowers':
      for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) line(x - Math.cos(a) * 4.5, y - Math.sin(a) * 4.5, x + Math.cos(a) * 4.5, y + Math.sin(a) * 4.5);
      if (wx.kind === 'snowshowers') tri(); break;
    case 'thunder': ctx.beginPath(); ctx.moveTo(x + 2, y - 6); ctx.lineTo(x - 3, y + 0.5); ctx.lineTo(x, y + 0.5); ctx.lineTo(x - 2, y + 6); ctx.lineTo(x + 3.5, y - 1.5); ctx.lineTo(x + 0.5, y - 1.5); ctx.closePath(); ctx.fill(); break;
    case 'fog': line(x - 5, y - 3, x + 5, y - 3); line(x - 5, y, x + 5, y); line(x - 5, y + 3, x + 5, y + 3); break;
    default: break;
  }
  ctx.restore();
}

function labelAt(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.save(); ctx.font = 'bold 10px system-ui, sans-serif'; ctx.fillStyle = color; haloText(ctx, text, x, y); ctx.restore();
}

export function drawChart(ctx: CanvasRenderingContext2D, W: number, H: number, cs: CrossSection, layers: Layers, hc = false): Geometry {
  // high-contrast mode: black on white, hatching instead of grey / coloured fills (print, outdoor use)
  const P = hc ? { ...C, text: '#000', axis: '#000', grid: '#8a95a1', terrainLine: '#000', zero: '#000', minus10: '#000', isotach: '#000', fl: '#000', lcl: '#000', path: '#000', tail: '#000', head: '#000', precip: '#000', cape: '#000', corridor: '#000', barb: '#000' } : C;
  const HP = hc ? { h1: pattern(ctx, 'h1'), h2: pattern(ctx, 'h2'), h3: pattern(ctx, 'h3'), v: pattern(ctx, 'v'), dots: pattern(ctx, 'dots'), terrain: pattern(ctx, 'terrain'), sparse: pattern(ctx, 'sparse') } : null;
  ctx.save();
  ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
  ctx.font = '11px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.textBaseline = 'alphabetic';

  const plotH = H - (M.top + M.bottom);
  const x0 = M.left, x1 = W - M.right, y0 = M.top, y1 = M.top + plotH;
  const xOfD = (d: number) => x0 + (d / cs.totalNM) * (x1 - x0);
  const yOfFt = (ft: number) => y1 - (ft / cs.yMaxFt) * (y1 - y0);
  const S = cs.samples, n = S.length;
  const timeMode = cs.mode === 'time';   // one airport: x = time instead of distance
  const sx = S.map((s) => xOfD(s.d));
  const geo: Geometry = { W, H, x0, x1, y0, y1, xOfD, yOfFt, sampleX: sx };
  const colMid = (i: number): [number, number] => [i === 0 ? x0 : (sx[i - 1] + sx[i]) / 2, i === n - 1 ? x1 : (sx[i] + sx[i + 1]) / 2];

  // ---- header: model, run, valid times on every chart ----
  ctx.fillStyle = P.text; ctx.font = 'bold 12px system-ui, sans-serif';
  const cloudTxt = cs.cloud.mode === 'model' ? `cloud: model cover ≥ ${cs.cloud.modelThreshold} %` : `cloud: RH-derived (eff. RH ≥ ${cs.cloud.rhThreshold} %)`;
  ctx.fillText(`${cs.modelLabel} · run ${fmtUtcDateTime(cs.runInitMs)} · valid ${fmtUtc(cs.validFromMs)}–${fmtUtc(cs.validToMs)} · ${timeMode ? 'from' : 'dep'} ${fmtUtc(cs.depMs)} (${fmtLocal(cs.depMs)} LT)`, 6, 14);
  ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = P.axis;
  ctx.fillText(timeMode ? `weather over ${cs.waypoints[0].name} for ${cs.totalNM.toFixed(0)} h · reference altitude ${cs.cruiseFt.toFixed(0)} ft · ${cloudTxt}` : `${cs.totalNM.toFixed(0)} NM · cruise ${cs.cruiseFt.toFixed(0)} ft · ${cloudTxt}`, 6, 28);

  // ---- time axis (top) ----
  const etaAtD = (d: number): number => {
    // after a stop the clock restarts from the departure time; the 1e-6 NM tolerance keeps a tick exactly AT the stop on its arrival time
    for (let i = 0; i < n - 1; i++) if (d <= S[i + 1].d + 1e-6) { const t0 = S[i].departMs ?? S[i].etaMs; const f = Math.min(1, (d - S[i].d) / (S[i + 1].d - S[i].d)); return t0 + f * (S[i + 1].etaMs - t0); }
    return S[n - 1].etaMs;
  };
  const steps = [5, 10, 20, 25, 50, 100, 200];
  const step = steps.find((s) => ((x1 - x0) * s) / cs.totalNM >= 78) ?? 200;
  const hSteps = [1, 2, 3, 6, 12, 24];
  const stepH = hSteps.find((s) => ((x1 - x0) * s) / Math.max(1, cs.totalNM) >= 74) ?? 24;
  ctx.fillStyle = P.text; ctx.textAlign = 'center';
  if (timeMode) {
    // ticks at clock times (UTC multiples of stepH), dates at 00:00 UTC
    const ms = stepH * 3600e3;
    for (let t = Math.ceil(cs.depMs / ms) * ms; t <= cs.arrMs + 1; t += ms) {
      const x = xOfD((t - cs.depMs) / 3600e3);
      ctx.fillStyle = P.axis; ctx.fillRect(x - 0.5, y0 - 6, 1, 6);
      ctx.fillStyle = P.text; ctx.fillText(fmtUtc(t), x, y0 - 25);
      ctx.fillStyle = P.axis; ctx.fillText(`${fmtLocal(t)} LT`, x, y0 - 11);
      if (new Date(t).getUTCHours() === 0) {
        ctx.fillStyle = P.text; ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.fillText(new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }), x, y0 - 42);
        ctx.font = '11px system-ui, sans-serif';
        ctx.strokeStyle = 'rgba(28,39,51,0.35)'; ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, y0); ctx.lineTo(Math.round(x) + 0.5, y1); ctx.stroke(); ctx.setLineDash([]);
      }
    }
  } else {
    const stopXs = (cs.stops ?? []).map((st) => xOfD(st.d));
    for (let d = 0; d <= cs.totalNM + 1e-6; d += step) {
      const x = xOfD(d), e = etaAtD(d);
      if (stopXs.some((sxp) => Math.abs(sxp - x) < 44)) continue;      // the stop has its own label (arrival → departure)
      ctx.fillStyle = P.axis; ctx.fillRect(x - 0.5, y0 - 6, 1, 6);
      ctx.fillStyle = P.text; ctx.fillText(fmtUtc(e), x, y0 - 25);
      ctx.fillStyle = P.axis; ctx.fillText(`${fmtLocal(e)} LT`, x, y0 - 11);
    }
    for (const st of cs.stops ?? []) {   // at a stop: arrival and departure
      const x = xOfD(st.d);
      ctx.fillStyle = P.axis; ctx.fillRect(x - 0.5, y0 - 6, 1, 6);
      ctx.fillStyle = P.text; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.fillText(`${fmtUtc(st.arrMs)}→${fmtUtc(st.depMs)}`, x, y0 - 25); ctx.font = '11px system-ui, sans-serif';
      ctx.fillStyle = P.axis; ctx.fillText(`${fmtLocal(st.arrMs)}→${fmtLocal(st.depMs)} LT`, x, y0 - 11);
    }
  }
  ctx.textAlign = 'left';
  cs.waypoints.forEach((w, k) => {
    const x = xOfD(cs.waypointDistances[k] ?? 0);
    ctx.fillStyle = P.text; ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = k === 0 ? 'left' : k === cs.waypoints.length - 1 ? 'right' : 'center';
    ctx.fillText(w.name, x, y0 - 42);
  });
  ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';

  // ---- plot frame + altitude grid ----
  ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.fillStyle = P.axis; ctx.textAlign = 'right';
  for (let ft = 0; ft <= cs.yMaxFt; ft += 1000) {
    const y = Math.round(yOfFt(ft)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    ctx.fillText(String(ft), x0 - 5, y + 4);
  }
  ctx.save(); ctx.translate(12, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText('ft AMSL', 0, 0); ctx.restore();
  ctx.textAlign = 'left';

  ctx.save();
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();

  // ---- optional sky background: blue by day, dark at night, gradient through twilight (sun elevation −6°…+6°) ----
  if (layers.sky && !hc) {
    for (let i = 0; i < n; i++) {
      const [xa, xb] = colMid(i);
      const t = Math.min(1, Math.max(0, (S[i].sunElev + 6) / 12));
      const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
      ctx.fillStyle = `rgb(${mix(29, 207)},${mix(39, 227)},${mix(64, 247)})`;
      ctx.fillRect(xa, y0, xb - xa + 0.6, y1 - y0);
    }
  }
  // ---- clouds (cells of one sample column x one altitude row) ----
  const rowH = (cs.rowFt / cs.yMaxFt) * (y1 - y0);
  if (layers.clouds) {
    for (let i = 0; i < n; i++) {
      const [xa, xb] = colMid(i);
      S[i].cloudFrac.forEach((fr, k) => {
        if (!(fr > 0) && !S[i].inCloud[k]) return;
        const yc = yOfFt(cs.altitudes[k]);
        ctx.fillStyle = HP ? HP[cloudPatternKind(fr)] : `rgba(${P.cloud[0]},${P.cloud[1]},${P.cloud[2]},${(0.2 + 0.6 * fr).toFixed(3)})`;
        ctx.fillRect(xa, yc - rowH / 2, xb - xa + 0.6, rowH + 0.6);
      });
    }
  }
  // ---- icing index (autorouter / Ogimet formula): green, 30–80 moderate, > 80 severe (white hatch on dark green) ----
  if (layers.iceIdx) {
    const sev = hatch(ctx, 'rgba(255,255,255,0.85)');
    for (let i = 0; i < n; i++) {
      const [xa, xb] = colMid(i);
      S[i].ice.forEach((ic, k) => {
        if (!(ic.index >= 30)) return;
        const yc = yOfFt(cs.altitudes[k]);
        const severe = ic.index > 80;
        ctx.fillStyle = HP ? (severe ? '#000' : HP.v) : severe ? 'rgba(15,100,35,0.85)' : 'rgba(46,160,67,0.45)';
        ctx.fillRect(xa, yc - rowH / 2, xb - xa + 0.6, rowH + 0.6);
        if (severe && !HP) { ctx.fillStyle = sev; ctx.fillRect(xa, yc - rowH / 2, xb - xa + 0.6, rowH + 0.6); }
      });
    }
  }
  // ---- icing-possible mask (hatched) ----
  if (layers.icing) {
    ctx.fillStyle = HP ? HP.dots : hatch(ctx, 'rgba(230,81,0,0.7)');
    for (let i = 0; i < n; i++) {
      const [xa, xb] = colMid(i);
      S[i].icing.forEach((ic, k) => {
        if (!ic) return;
        const yc = yOfFt(cs.altitudes[k]);
        ctx.fillRect(xa, yc - rowH / 2, xb - xa + 0.6, rowH + 0.6);
      });
    }
  }
  // ---- isotherms: 0 °C red dotted, every other 10 °C green (as on the autorouter GRAMET), labelled ----
  const lerpX = (fi: number) => { const i0 = Math.min(n - 1, Math.floor(fi)), i1 = Math.min(n - 1, i0 + 1); return sx[i0] + (sx[i1] - sx[i0]) * (fi - i0); };
  const lerpY = (fk: number) => yOfFt(fk * cs.rowFt);
  const strokeLevel = (field: number[][], level: number, color: string, w: number, dash: number[], label: string) => {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash(dash);
    const lines = isoPolylines(field, level);
    for (const pl of lines) {
      ctx.beginPath();
      pl.forEach(([fi, fk], j) => (j ? ctx.lineTo(lerpX(fi), lerpY(fk)) : ctx.moveTo(lerpX(fi), lerpY(fk))));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const pl of lines) {
      if (pl.length < 3) continue;
      const left = pl.reduce((m, p) => (p[0] < m[0] ? p : m), pl[0]);
      labelAt(ctx, label, lerpX(left[0]) + 4, lerpY(left[1]) - 3, color);
    }
  };
  if (layers.isotherms) {
    const field = S.map((s) => s.T);
    const all = field.flat().filter(Number.isFinite);
    if (all.length) {
      for (let L = Math.ceil(Math.min(...all) / 10) * 10; L <= Math.floor(Math.max(...all) / 10) * 10; L += 10) {
        if (L === 0) strokeLevel(field, 0, P.zero, hc ? 3.2 : 2.8, [1.5, 5], '0°');
        else strokeLevel(field, L, P.minus10, hc ? 1.4 : 1.2, hc ? [6, 3] : [], `${L > 0 ? '+' : ''}${L}°`);
      }
    }
    // the model's own freezing level as a check (ICON only)
    ctx.strokeStyle = P.zero; ctx.fillStyle = '#fff'; ctx.lineWidth = 1.4;
    S.forEach((s, i) => {
      if (s.fzlFt === undefined || i % 2) return;
      const x = sx[i], y = yOfFt(s.fzlFt);
      ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 4, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    });
  }
  // ---- isotachs: strong wind, brown dash + 1 / 2 / 3 dots for 25 / 50 / 75 kt ----
  if (layers.isotachs) {
    const sp = S.map((s) => s.u.map((u, k) => Math.hypot(u, s.v[k])));
    const mx = Math.max(0, ...sp.flat().filter(Number.isFinite));
    const patterns: [number, number[]][] = [[25, [9, 3, 2, 3]], [50, [9, 3, 2, 3, 2, 3]], [75, [9, 3, 2, 3, 2, 3, 2, 3]]];
    for (const [lv, dash] of patterns) if (mx >= lv) strokeLevel(sp, lv, P.isotach, 1.6, dash, `${lv}kt`);
  }
  // ---- terrain corridor: highest terrain within 5 NM of the track (light brown) ----
  if (layers.corridor && S.some((s) => s.terrainMaxM > s.terrainM + 1)) {
    ctx.beginPath();
    S.forEach((s, i) => { const y = yOfFt(s.terrainMaxM * FT_PER_M); if (i) ctx.lineTo(sx[i], y); else ctx.moveTo(sx[i], y); });
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(sx[i], yOfFt(S[i].terrainM * FT_PER_M));
    ctx.closePath(); ctx.fillStyle = HP ? HP.sparse : 'rgba(201,166,107,0.5)'; ctx.fill();
    ctx.strokeStyle = P.corridor; ctx.lineWidth = 1.6; ctx.setLineDash(hc ? [5, 3] : []); ctx.beginPath();
    S.forEach((s, i) => { const y = yOfFt(s.terrainMaxM * FT_PER_M); if (i) ctx.lineTo(sx[i], y); else ctx.moveTo(sx[i], y); });
    ctx.stroke(); ctx.setLineDash([]);
  }
  // ---- terrain ----
  ctx.beginPath(); ctx.moveTo(sx[0], y1);
  S.forEach((s, i) => ctx.lineTo(sx[i], yOfFt(s.terrainM * FT_PER_M)));
  ctx.lineTo(sx[n - 1], y1); ctx.closePath();
  ctx.fillStyle = HP ? HP.terrain : P.terrain; ctx.fill();
  ctx.strokeStyle = P.terrainLine; ctx.lineWidth = hc ? 2.4 : 1.5; ctx.beginPath();
  S.forEach((s, i) => { const y = yOfFt(s.terrainM * FT_PER_M); if (i) ctx.lineTo(sx[i], y); else ctx.moveTo(sx[i], y); });
  ctx.stroke();

  // ---- FL lines ----
  if (layers.flLines) {
    ctx.strokeStyle = P.fl; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.fillStyle = P.fl; ctx.font = '10px system-ui, sans-serif';
    FL_LINES.forEach((fl, k) => {
      ctx.beginPath(); let started = false;
      S.forEach((s, i) => { const v = s.flFt[k]; if (v === null || v === undefined) { started = false; return; } const y = yOfFt(v); if (started) ctx.lineTo(sx[i], y); else { ctx.moveTo(sx[i], y); started = true; } });
      ctx.stroke();
      const first = S.findIndex((s) => s.flFt[k] !== null);
      if (first >= 0) { ctx.setLineDash([]); haloText(ctx, `FL${String(fl).padStart(3, '0')}`, x0 + 3, yOfFt(S[first].flFt[k] as number) - 3); ctx.setLineDash([2, 3]); }
    });
    ctx.setLineDash([]); ctx.font = '11px system-ui, sans-serif';
  }
  // ---- surface-based LCL estimate ----
  if (layers.lcl) {
    ctx.strokeStyle = P.lcl; ctx.fillStyle = P.lcl; ctx.lineWidth = 1.6; ctx.setLineDash([7, 4]); ctx.beginPath();
    let started = false;
    S.forEach((s, i) => { if (s.lclAmslFt === undefined) { started = false; return; } const y = yOfFt(s.lclAmslFt); if (started) ctx.lineTo(sx[i], y); else { ctx.moveTo(sx[i], y); started = true; } });
    ctx.stroke(); ctx.setLineDash([]);
    S.forEach((s, i) => { if (s.lclAmslFt !== undefined && i % 2 === 0) { ctx.beginPath(); ctx.arc(sx[i], yOfFt(s.lclAmslFt), 2.3, 0, 2 * Math.PI); ctx.fill(); } });
  }
  // ---- wind barbs and temperatures at model levels ----
  const pxPerCol = n > 1 ? (x1 - x0) / (n - 1) : 50;
  const every = Math.max(2, Math.ceil(52 / pxPerCol)); // at least 2: the columns in between carry the temperatures
  if (layers.barbs || layers.temps) {
    for (let i = 0; i < n; i += 1) {
      const isBarb = i % every === 0, isTemp = (i + Math.ceil(every / 2)) % every === 0 && i % every !== 0;
      if (!isBarb && !isTemp) continue;
      if (S[i].invalid) continue;
      // greedy from the ground up: keep a barb only if it is far enough above the previous one
      let lastY = Infinity;
      const gap = isBarb ? 26 : 14;
      const lv = S[i].col.nodes.filter((nd) => nd.kind === 'level' && nd.z * FT_PER_M <= cs.yMaxFt && nd.z * FT_PER_M >= 0).sort((a, b) => a.z - b.z);
      for (const nd of lv) {
        const y = yOfFt(nd.z * FT_PER_M);
        if (lastY - y < gap) continue;
        if (layers.barbs && isBarb && nd.u !== undefined && nd.v !== undefined) {
          const spd = Math.hypot(nd.u, nd.v), dir = ((Math.atan2(-nd.u, -nd.v) * 180) / Math.PI + 360) % 360;
          if (layers.sky) { ctx.shadowColor = 'rgba(255,255,255,0.95)'; ctx.shadowBlur = 4; } // keep barbs readable on the dark night sky
          drawBarb(ctx, sx[i], y, spd, dir, nd.cc, hc ? 2 : 1.3, P.barb);
          ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
          lastY = y;
        } else if (layers.temps && isTemp && nd.T !== undefined) {
          ctx.fillStyle = hc ? '#000' : nd.T <= 0 ? '#0b4f9c' : '#7a3b00'; ctx.textAlign = 'center';
          haloText(ctx, `${Math.round(nd.T)}°`, sx[i], y + 4);
          lastY = y;
        }
      }
    }
    ctx.textAlign = 'left';
  }
  // ---- planned flight path ----
  if (layers.path && !timeMode) {
    for (const pass of hc ? [0, 1] : [1]) {   // high contrast: white halo under the path so it stands out from the hatching
      ctx.strokeStyle = pass === 0 ? '#fff' : P.path; ctx.lineWidth = pass === 0 ? 7 : hc ? 3.4 : 2.6; ctx.lineJoin = 'round'; ctx.beginPath();
      cs.path.forEach((p, i) => { const x = xOfD(p.d), y = yOfFt(p.altFt); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
    }
    ctx.fillStyle = P.path;
    const marks = cs.pathMarks ?? [{ d: cs.tocNM, altFt: cs.peakFt, label: 'TOC' }, { d: cs.todNM, altFt: cs.peakFt, label: 'TOD' }];
    marks.forEach((m, mi) => {
      const x = xOfD(m.d), y = yOfFt(m.altFt);
      ctx.beginPath();
      if (m.label === 'STOP') ctx.rect(x - 4.5, y - 4.5, 9, 9); else ctx.arc(x, y, 4, 0, 2 * Math.PI);   // a square where the aircraft lands
      ctx.fill();
      // a short leg puts TOC and TOD close together: spread their labels apart instead of printing them on top of each other
      const nx = marks[mi + 1] ? xOfD(marks[mi + 1].d) : Infinity, px = marks[mi - 1] ? xOfD(marks[mi - 1].d) : -Infinity;
      const align: CanvasTextAlign = m.label === 'TOC' && marks[mi + 1]?.label === 'TOD' && nx - x < 46 ? 'right' : m.label === 'TOD' && marks[mi - 1]?.label === 'TOC' && x - px < 46 ? 'left' : 'center';
      ctx.textAlign = align; haloText(ctx, m.label, x + (align === 'right' ? -3 : align === 'left' ? 3 : 0), y - 9); ctx.textAlign = 'left';
    });
  }
  ctx.restore(); // end clip

  // ---- day / night band along the top of the plot (sun elevation at each position and ETA) ----
  if (layers.sun) {
    const PH = { day: '#ffd54f', civil: '#fb8c00', night: '#1a237e' } as const;
    for (let i = 0; i < n; i++) {
      const [xa, xb] = colMid(i), ph = sunPhase(S[i].sunElev);
      if (HP) { if (ph === 'day') continue; ctx.fillStyle = ph === 'civil' ? HP.h2 : '#000'; } else ctx.fillStyle = PH[ph];
      ctx.fillRect(xa, y0, xb - xa + 0.6, 5);
    }
    if (HP) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, 5); }
  }

  // ---- waypoint verticals, field elevations ----
  ctx.strokeStyle = 'rgba(28,39,51,0.45)'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  if (!timeMode) cs.waypointDistances.forEach((d) => { const x = Math.round(xOfD(d)) + 0.5; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, H - 6); ctx.stroke(); });
  ctx.setLineDash([]);
  ctx.fillStyle = P.terrainLine;
  cs.waypoints.forEach((w, k) => {
    const end = k === 0 || k === cs.waypoints.length - 1;
    if (!end && w.elevFt === undefined) return;          // an intermediate airport gets its field elevation, a plain coordinate does not
    const ft = w.elevFt ?? S[k === 0 ? 0 : n - 1].terrainM * FT_PER_M;
    ctx.textAlign = !end ? 'center' : k === 0 ? 'left' : 'right';
    const x = !end ? xOfD(cs.waypointDistances[k] ?? 0) : k === 0 ? x0 + 4 : x1 - 4;
    haloText(ctx, `${w.name} ${ft.toFixed(0)} ft`, x, y1 - 5);
  });
  ctx.textAlign = 'left';

  // ---- model levels in the right margin: filled = native, hollow = interpolated by the provider ----
  const lastCol = S[n - 1].col.nodes.filter((nd) => nd.kind === 'level' && nd.z * FT_PER_M <= cs.yMaxFt);
  ctx.font = '10px system-ui, sans-serif';
  for (const nd of lastCol) {
    const y = yOfFt(nd.z * FT_PER_M);
    ctx.beginPath(); ctx.arc(x1 + 8, y, 3, 0, 2 * Math.PI);
    if (nd.native === false) { ctx.strokeStyle = P.axis; ctx.lineWidth = 1.2; ctx.stroke(); } else { ctx.fillStyle = P.axis; ctx.fill(); }
    ctx.fillStyle = P.axis; ctx.fillText(`${nd.p}${nd.native === false ? 'i' : ''}`, x1 + 15, y + 3);
  }
  ctx.fillText('hPa', x1 + 15, y0 - 3);
  ctx.font = '11px system-ui, sans-serif';

  // frame
  ctx.strokeStyle = P.axis; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
  // distance axis
  ctx.fillStyle = P.axis; ctx.textAlign = 'center';
  if (timeMode) for (let d = 0; d <= cs.totalNM + 1e-6; d += stepH) ctx.fillText(`+${d.toFixed(0)}h`, xOfD(d), y1 + 13);
  else for (let d = 0; d <= cs.totalNM + 1e-6; d += step) ctx.fillText(`${d.toFixed(0)}`, xOfD(d), y1 + 13);
  ctx.textAlign = 'right'; if (!timeMode) ctx.fillText('NM', x0 - 6, y1 + 13); ctx.textAlign = 'left';

  // ---- strip 1: along-track wind at the planned altitude ----
  const sy0 = y1 + 24, sh = 66;
  if (timeMode) {
    // surface wind over the airport: speed as bars, gusts as a dashed line (kt)
    const wmax = Math.max(15, Math.ceil(Math.max(...S.map((s) => Math.max(s.wind10Kt ?? 0, s.gust10Kt ?? 0))) / 5) * 5);
    const yb = sy0 + sh - 3, hh = sh - 14;
    ctx.strokeStyle = P.grid; ctx.strokeRect(x0 + 0.5, sy0 + 0.5, x1 - x0, sh);
    ctx.fillStyle = P.axis; ctx.textAlign = 'right'; ctx.fillText(`${wmax}`, x0 - 5, sy0 + 12); ctx.fillText('0', x0 - 5, yb + 3); ctx.textAlign = 'left';
    if (layers.wind) {
      const bw = Math.max(2, Math.min(18, pxPerCol * 0.8));
      S.forEach((s, i) => {
        if (s.wind10Kt === undefined) return;
        const h = (s.wind10Kt / wmax) * hh, bx = sx[i] - bw / 2, by = yb - h;
        if (HP) { ctx.fillStyle = HP.h2; ctx.fillRect(bx, by, bw, h); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, h - 1)); }
        else { ctx.fillStyle = '#5b8fd1'; ctx.fillRect(bx, by, bw, h); }
        if (i % every === 0) { ctx.fillStyle = P.text; ctx.textAlign = 'center'; ctx.fillText(`${Math.round(s.wind10Kt)}`, sx[i], by - 3); ctx.textAlign = 'left'; }
      });
      ctx.strokeStyle = hc ? '#000' : '#0b4f9c'; ctx.lineWidth = 1.6; ctx.setLineDash([5, 3]); ctx.beginPath();
      let started = false;
      S.forEach((s, i) => { if (s.gust10Kt === undefined) { started = false; return; } const y = yb - (s.gust10Kt / wmax) * hh; if (started) ctx.lineTo(sx[i], y); else { ctx.moveTo(sx[i], y); started = true; } });
      ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = P.text; ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText('Surface wind (10 m): speed (bars) and gusts (dashed), kt', x0, sy0 - 5);
      ctx.font = '11px system-ui, sans-serif';
    }
  } else {
  const vmax = Math.max(20, Math.ceil(Math.max(...S.map((s) => Math.abs(s.tailKt ?? 0))) / 10) * 10);
  const yz = sy0 + sh / 2;
  ctx.strokeStyle = P.grid; ctx.strokeRect(x0 + 0.5, sy0 + 0.5, x1 - x0, sh);
  ctx.beginPath(); ctx.moveTo(x0, yz); ctx.lineTo(x1, yz); ctx.strokeStyle = P.axis; ctx.stroke();
  ctx.fillStyle = P.axis; ctx.textAlign = 'right';
  ctx.fillText(`+${vmax}`, x0 - 5, sy0 + 10); ctx.fillText('0', x0 - 5, yz + 4); ctx.fillText(`−${vmax}`, x0 - 5, sy0 + sh - 2);
  ctx.textAlign = 'left';
  if (layers.wind) {
    const bw = Math.max(2, Math.min(18, pxPerCol * 0.8));
    S.forEach((s, i) => {
      if (s.tailKt === undefined) return;
      const h = (s.tailKt / vmax) * (sh / 2 - 3);
      const bx = sx[i] - bw / 2, by = h >= 0 ? yz - h : yz, bh = Math.abs(h);
      if (HP) {   // tailwind: hatched with outline, headwind: solid
        if (s.tailKt >= 0) { ctx.fillStyle = HP.h2; ctx.fillRect(bx, by, bw, bh); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1)); }
        else { ctx.fillStyle = '#000'; ctx.fillRect(bx, by, bw, bh); }
      } else { ctx.fillStyle = s.tailKt >= 0 ? P.tail : P.head; ctx.fillRect(bx, by, bw, bh); }
      if (i % every === 0) {
        ctx.fillStyle = P.text; ctx.textAlign = 'center';
        ctx.fillText(`${s.tailKt >= 0 ? '+' : '−'}${Math.abs(s.tailKt).toFixed(0)}`, sx[i], h >= 0 ? yz - h - 3 : yz - h + 11);
        ctx.textAlign = 'left';
      }
    });
    ctx.fillStyle = P.text; ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.fillText('Along-track wind at planned altitude, kt  (above the line = tailwind, below = headwind)', x0, sy0 - 5);
    ctx.font = '11px system-ui, sans-serif';
  }

  }

  // ---- strip 2: precipitation, CAPE, convection flag ----
  const py0 = sy0 + sh + 20, ph = 92;
  ctx.strokeStyle = P.grid; ctx.strokeRect(x0 + 0.5, py0 + 0.5, x1 - x0, ph);
  if (layers.precip) {
    const pmax = Math.max(1, Math.ceil(Math.max(...S.map((s) => s.col.single.precip ?? 0))));
    const cmax = Math.max(500, Math.ceil(Math.max(...S.map((s) => s.col.single.cape ?? 0)) / 500) * 500);
    const bw = Math.max(2, Math.min(18, pxPerCol * 0.8));
    S.forEach((s, i) => {
      const pr = s.col.single.precip ?? 0;
      const h = (pr / pmax) * (ph - 40);
      ctx.fillStyle = HP ? HP.h3 : P.precip; ctx.fillRect(sx[i] - bw / 2, py0 + ph - h, bw, h);
      if (HP && h > 0) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(sx[i] - bw / 2 + 0.5, py0 + ph - h + 0.5, bw - 1, h - 1); }
    });
    ctx.strokeStyle = P.cape; ctx.lineWidth = 2; ctx.setLineDash(hc ? [6, 3] : []); ctx.beginPath();
    S.forEach((s, i) => { const y = py0 + ph - ((s.col.single.cape ?? 0) / cmax) * (ph - 40); if (i) ctx.lineTo(sx[i], y); else ctx.moveTo(sx[i], y); });
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = P.precip; ctx.textAlign = 'right'; ctx.fillText(`${pmax} mm/h`, x0 - 5, py0 + 14); ctx.fillText('0', x0 - 5, py0 + ph);
    ctx.fillStyle = P.cape; ctx.textAlign = 'left'; ctx.fillText(`${cmax}`, x1 + 5, py0 + 14); ctx.fillText('J/kg', x1 + 5, py0 + 26); ctx.fillText('0', x1 + 5, py0 + ph);
    S.forEach((s, i) => {
      const f = convectionFlag(s.col.single.cape);
      if (!f) return;
      ctx.fillStyle = f === 'CB' ? P.head : P.cape; ctx.textAlign = 'center'; ctx.font = 'bold 10px system-ui, sans-serif';
      if (i % 2 === 0) ctx.fillText(f, sx[i], py0 + 10);
    });
    // weather symbols (model weather code) and the freezing-precipitation flag
    const symStep = Math.max(1, Math.ceil(16 / pxPerCol));
    S.forEach((s, i) => {
      if (i % symStep === 0 && s.wx.kind !== 'none') drawWx(ctx, sx[i], py0 + 31, s.wx, hc);
      if (s.fz && i % 2 === 0) { ctx.textAlign = 'center'; labelAt(ctx, s.fz === 'model' ? 'FZRA' : 'FZRA?', sx[i], py0 + 21, P.head); ctx.textAlign = 'left'; }
    });
    ctx.textAlign = 'left'; ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = P.text;
    ctx.fillText(`bars: precipitation (mm/h) · line: CAPE · TCU ≥ ${CAPE_TCU}, CB ≥ ${CAPE_CB} J/kg (heuristic) · symbols: weather code · FZRA?: rain, warm air over sub-zero air`, x0 + 4, py0 + ph + 12);
    ctx.font = '11px system-ui, sans-serif';
  }
  ctx.restore();
  return geo;
}

export function emptyMessage(ctx: CanvasRenderingContext2D, W: number, H: number, msg: string) {
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.axis; ctx.font = '14px system-ui, sans-serif'; ctx.textAlign = 'center';
  const words = msg.split(' '); let line = ''; let y = H / 2 - 10;
  for (const w of words) { if (ctx.measureText(line + w).width > W - 40) { ctx.fillText(line, W / 2, y); y += 20; line = ''; } line += w + ' '; }
  ctx.fillText(line, W / 2, y); ctx.textAlign = 'left';
}

export class ChartView {
  private base = document.createElement('canvas');
  private geo: Geometry | null = null;
  private cs: CrossSection | null = null;
  private layers: Layers = DEFAULT_LAYERS;
  private hc = false;
  private message = 'Enter a route and press Update.';
  private cross: { i: number; ft: number } | null = null;
  constructor(private canvas: HTMLCanvasElement, private onHover: (h: { i: number; altFt: number } | null) => void) {
    canvas.style.touchAction = 'pan-y';
    const move = (e: PointerEvent) => this.pointer(e);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', move);
    canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.setCross(null); });
    new ResizeObserver(() => this.render()).observe(canvas.parentElement!);
  }
  set(cs: CrossSection | null, layers: Layers, message?: string, highContrast = false) {
    this.cs = cs; this.layers = layers; this.hc = highContrast; if (message) this.message = message;
    this.cross = null; this.render();
  }
  private pointer(e: PointerEvent) {
    if (!this.geo || !this.cs) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const g = this.geo;
    if (x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1) { this.setCross(null); return; }
    let best = 0;
    g.sampleX.forEach((sx, i) => { if (Math.abs(sx - x) < Math.abs(g.sampleX[best] - x)) best = i; });
    const ft = ((g.y1 - y) / (g.y1 - g.y0)) * this.cs.yMaxFt;
    this.setCross({ i: best, ft });
  }
  private setCross(c: { i: number; ft: number } | null) {
    this.cross = c; this.paint();
    this.onHover(c ? { i: c.i, altFt: c.ft } : null);
  }
  render() {
    const parent = this.canvas.parentElement!;
    const W = Math.max(320, Math.floor(parent.clientWidth));
    const dpr = window.devicePixelRatio || 1;
    const H = this.cs ? chartHeight(W) : 220;
    for (const c of [this.base, this.canvas]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    this.canvas.style.width = `${W}px`; this.canvas.style.height = `${H}px`;
    const ctx = this.base.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.cs) this.geo = drawChart(ctx, W, H, this.cs, this.layers, this.hc);
    else { this.geo = null; emptyMessage(ctx, W, H, this.message); }
    this.paint();
  }
  private paint() {
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.base, 0, 0);
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.cross && this.geo && this.cs) {
      const g = this.geo, x = g.sampleX[this.cross.i], y = g.yOfFt(this.cross.ft);
      ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, g.y0); ctx.lineTo(x, g.H - 6); ctx.moveTo(g.x0, y); ctx.lineTo(g.x1, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 2 * Math.PI); ctx.fill();
    }
  }
  /** The chart re-drawn at `scale` × CSS pixels (no crosshair), for PNG export. */
  renderForExport(scale = 2): HTMLCanvasElement | null {
    if (!this.cs) return null;
    const W = Math.max(320, Math.floor(this.canvas.parentElement!.clientWidth)), H = chartHeight(W);
    const c = document.createElement('canvas'); c.width = Math.round(W * scale); c.height = Math.round(H * scale);
    const ctx = c.getContext('2d')!; ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawChart(ctx, W, H, this.cs, this.layers, this.hc);
    return c;
  }
}

