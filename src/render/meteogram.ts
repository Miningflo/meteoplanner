// Airfield meteogram on Canvas 2D.
import type { Meteogram, Series } from '../met/meteogram';
import { fmtLocal, fmtUtc, fmtUtcDateTime } from '../time';
import { cloudPatternKind, pattern } from './patterns';

const C0 = { text: '#1c2733', axis: '#5b6b7b', grid: '#e1e7ee', frame: '#c4cfdb', wind: '#0b4f9c', gust: '#6aa3dd', cross: '#e65100', precip: '#2f7fd1', T: '#c62828', Td: '#2e7d32', fzl: '#0b6bcb', vis: '#7b1fa2', cloud: [86, 104, 128] };
const ML = 78, MR = 12;

export interface MeteogramOptions {
  /** departure / arrival time of the flight at this airfield, if any */
  marks: { label: string; ms: number }[];
  /** optional crosswind limit, kt */
  crossLimitKt?: number;
  /** black-on-white hatching instead of grey cells */
  highContrast?: boolean;
}

const ROWS = { cloud: 3 * 15, wind: 110, cross: 66, temp: 64, precip: 50, fzl: 58, vis: 58 };
const GAP = 22;
export function meteogramHeight(): number {
  return 86 + Object.values(ROWS).reduce((a, b) => a + b + GAP, 0) + 6;
}

function niceMax(v: number, steps: number[]): number { return steps.find((s) => s >= v) ?? Math.ceil(v / 10) * 10; }

export function drawMeteogram(ctx: CanvasRenderingContext2D, W: number, H: number, mg: Meteogram, opt: MeteogramOptions) {
  // high contrast: every line black (gust / dew point stay dashed so the pairs remain distinguishable)
  const C = opt.highContrast ? { ...C0, wind: '#000', gust: '#000', cross: '#000', precip: '#000', T: '#000', Td: '#000', fzl: '#000', vis: '#000', axis: '#000' } : C0;
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.font = '11px system-ui, sans-serif';
  const fc = mg.fc;
  ctx.fillStyle = C.text; ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.fillText(`${fc.icao} ${fc.name} · ${fc.modelLabel} · run ${fmtUtcDateTime(fc.runInitMs)}`, 6, 15);
  ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = C.axis;
  const rw = [...new Set(mg.runways.map((r) => r.ident))].join(' ');
  ctx.fillText(mg.runways.length ? `runways (true headings): ${rw} · crosswind for the runway end with the most headwind each step` : 'no runway data for this point: no crosswind', 6, 29);

  const x0 = ML, x1 = W - MR, span = mg.endMs - mg.startMs;
  const X = (t: number) => x0 + ((t - mg.startMs) / span) * (x1 - x0);

  // time axis
  ctx.textAlign = 'center';
  const first = Math.ceil(mg.startMs / 10800e3) * 10800e3;
  const ticksLabelY = 46;
  for (let t = first; t <= mg.endMs; t += 10800e3) {
    ctx.fillStyle = C.text; ctx.fillText(fmtUtc(t).replace('Z', ''), X(t), ticksLabelY - 8);
    ctx.fillStyle = C.axis; ctx.fillText(`${fmtLocal(t)}`, X(t), ticksLabelY + 3);
  }
  ctx.textAlign = 'right'; ctx.fillStyle = C.text; ctx.fillText('UTC', x0 - 6, ticksLabelY - 8); ctx.fillStyle = C.axis; ctx.fillText('local', x0 - 6, ticksLabelY + 3);
  ctx.textAlign = 'left';

  let y = 78;
  const frame = (h: number, label: string, unit = '') => {
    ctx.strokeStyle = C.frame; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y + 0.5, x1 - x0, h);
    ctx.strokeStyle = C.grid;
    for (let t = first; t <= mg.endMs; t += 10800e3) { ctx.beginPath(); ctx.moveTo(Math.round(X(t)) + 0.5, y); ctx.lineTo(Math.round(X(t)) + 0.5, y + h); ctx.stroke(); }
    // row title above the frame, so the left margin is free for the axis numbers
    ctx.fillStyle = C.text; ctx.font = 'bold 10.5px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText(label, x0, y - 6);
    if (unit) { const tw = ctx.measureText(label).width; ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = C.axis; ctx.fillText(unit, x0 + tw + 6, y - 6); }
    ctx.font = '11px system-ui, sans-serif';
  };
  const marksIn = (top: number, bottom: number) => {
    for (const m of opt.marks) {
      if (m.ms < mg.startMs || m.ms > mg.endMs) continue;
      ctx.strokeStyle = '#c2185b'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 3]);
      ctx.beginPath(); ctx.moveTo(X(m.ms), top); ctx.lineTo(X(m.ms), bottom); ctx.stroke(); ctx.setLineDash([]);
    }
  };
  const nodata = (h: number, msg: string) => { ctx.fillStyle = C.axis; ctx.font = 'italic 11px system-ui, sans-serif'; ctx.fillText(msg, x0 + 8, y + h / 2 + 4); ctx.font = '11px system-ui, sans-serif'; };
  const line = (s: Series, yOf: (v: number) => number, color: string, w = 2, dash: number[] = [], step = false) => {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.beginPath();
    let started = false, py = 0;
    s.t.forEach((t, i) => {
      const v = s.v[i]; if (v === null) { started = false; return; }
      const xx = X(t), yy = yOf(v);
      if (!started) { ctx.moveTo(xx, yy); started = true; } else { if (step) ctx.lineTo(xx, py); ctx.lineTo(xx, yy); }
      py = yy;
    });
    ctx.stroke(); ctx.setLineDash([]);
  };

  // ---- cloud cover (cells) ----
  frame(ROWS.cloud, 'Cloud cover');
  const hourW = (x1 - x0) / (span / 3600e3);
  const hcPat = { h1: pattern(ctx, 'h1'), h2: pattern(ctx, 'h2'), h3: pattern(ctx, 'h3'), v: pattern(ctx, 'v'), dots: pattern(ctx, 'dots'), terrain: pattern(ctx, 'terrain'), sparse: pattern(ctx, 'sparse') };
  const bands: [string, Series][] = [['high', mg.ccHigh], ['mid', mg.ccMid], ['low', mg.ccLow]];
  bands.forEach(([name, s], b) => {
    const by = y + b * 15;
    ctx.fillStyle = C.axis; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.fillText(name, x0 - 4, by + 11); ctx.textAlign = 'left';
    s.t.forEach((t, i) => {
      const v = s.v[i]; if (v === null) return;
      if (opt.highContrast) { if (v < 10) return; ctx.fillStyle = hcPat[cloudPatternKind(v / 100)]; }
      else ctx.fillStyle = `rgba(${C.cloud[0]},${C.cloud[1]},${C.cloud[2]},${(v / 100).toFixed(3)})`;
      // a cell is centred on its hour: clip it to the plot so the first / last cell does not cover the row labels
      const cl = Math.max(x0, X(t) - hourW / 2), cr = Math.min(x1, X(t) + hourW / 2);
      if (cr <= cl) return;
      ctx.fillRect(cl, by + 1, cr - cl, 14);
      if (opt.highContrast) { ctx.strokeStyle = '#000'; ctx.lineWidth = 0.6; ctx.strokeRect(cl + 0.3, by + 1.3, cr - cl - 0.6, 13.4); }
      if (hourW >= 24 && cr - cl >= 14) { ctx.fillStyle = opt.highContrast ? '#000' : v > 55 ? '#fff' : C.text; ctx.font = '9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(Math.round(v)), (cl + cr) / 2, by + 11); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif'; }
    });
  });
  marksIn(y, y + ROWS.cloud); y += ROWS.cloud + GAP;

  // ---- surface wind ----
  const wmax = niceMax(Math.max(10, ...mg.wind.map((w) => w.gust)), [10, 15, 20, 25, 30, 40, 50, 60]);
  frame(ROWS.wind, 'Wind 10 m', 'kt');
  const wy = (v: number) => y + ROWS.wind - 14 - (v / wmax) * (ROWS.wind - 38);
  ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif';
  for (const v of [0, wmax / 2, wmax]) ctx.fillText(String(v), x0 - 4, wy(v) + 3);
  ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
  const ws: Series = { t: mg.wind.map((w) => w.t), v: mg.wind.map((w) => w.spd) };
  const gs: Series = { t: mg.wind.map((w) => w.t), v: mg.wind.map((w) => w.gust) };
  // gust band
  ctx.fillStyle = opt.highContrast ? hcPat.dots : 'rgba(106,163,221,0.25)'; ctx.beginPath();
  mg.wind.forEach((w, i) => (i ? ctx.lineTo(X(w.t), wy(w.gust)) : ctx.moveTo(X(w.t), wy(w.gust))));
  for (let i = mg.wind.length - 1; i >= 0; i--) ctx.lineTo(X(mg.wind[i].t), wy(mg.wind[i].spd));
  ctx.closePath(); ctx.fill();
  line(gs, wy, C.gust, 1.4, [4, 3]); line(ws, wy, C.wind, 2.2);
  // direction text + arrow (arrow points where the wind blows TO)
  const step = Math.max(1, Math.round(54 / (hourW * 1)));
  mg.wind.filter((w) => w.res === 'hourly' || Math.round((w.t - mg.startMs) / 900e3) % 4 === 0).forEach((w, k) => {
    if (k % step || X(w.t) < x0 + 16) return;
    const xx = X(w.t), yy = y + 10, th = (((w.dir + 180) % 360) * Math.PI) / 180;
    ctx.strokeStyle = C.axis; ctx.fillStyle = C.axis; ctx.lineWidth = 1.2;
    const dx = Math.sin(th) * 6, dy = -Math.cos(th) * 6;
    ctx.beginPath(); ctx.moveTo(xx - dx, yy - dy); ctx.lineTo(xx + dx, yy + dy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(xx + dx, yy + dy); ctx.lineTo(xx + dx - Math.sin(th - 0.5) * 4, yy + dy + Math.cos(th - 0.5) * 4); ctx.lineTo(xx + dx - Math.sin(th + 0.5) * 4, yy + dy + Math.cos(th + 0.5) * 4); ctx.closePath(); ctx.fill();
    ctx.font = '9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(Math.round(w.dir)).padStart(3, '0'), xx, y + 28); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
  });
  const last15 = [...mg.wind].filter((w) => w.res === '15 min').pop();
  if (last15) {
    const hasHourly = mg.wind.some((w) => w.res === 'hourly');
    ctx.fillStyle = C.axis; ctx.font = '9.5px system-ui, sans-serif';
    ctx.fillText(hasHourly ? '◂ 15-min data' : '15-min data throughout', x0 + 4, y + ROWS.wind - 3);
    if (hasHourly) {
      ctx.fillText('hourly ▸', Math.min(X(last15.t) + 4, x1 - 46), y + ROWS.wind - 3);
      ctx.strokeStyle = C.axis; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(X(last15.t), y + 30); ctx.lineTo(X(last15.t), y + ROWS.wind); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.font = '11px system-ui, sans-serif';
  } else { ctx.fillStyle = C.axis; ctx.font = '9.5px system-ui, sans-serif'; ctx.fillText('hourly data (15-min exists for ICON-D2 only)', x0 + 4, y + ROWS.wind - 3); ctx.font = '11px system-ui, sans-serif'; }
  ctx.fillStyle = C.wind; ctx.fillText('— speed', x1 - 150, y + 12); ctx.fillStyle = C.gust; ctx.fillText('- - gust', x1 - 90, y + 12);
  marksIn(y, y + ROWS.wind); y += ROWS.wind + GAP;

  // ---- crosswind ----
  frame(ROWS.cross, 'Crosswind', 'kt, + from right');
  if (!mg.hasCross) nodata(ROWS.cross, 'no runway headings available for this point');
  else {
    const cm = niceMax(Math.max(10, opt.crossLimitKt ?? 0, ...mg.wind.map((w) => Math.abs(w.cross?.gustCrossKt ?? 0))), [10, 15, 20, 25, 30, 40]);
    const cy = (v: number) => y + ROWS.cross / 2 - (v / cm) * (ROWS.cross / 2 - 8);
    ctx.strokeStyle = C.axis; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, cy(0)); ctx.lineTo(x1, cy(0)); ctx.stroke();
    ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif'; ctx.fillText(`+${cm}`, x0 - 4, cy(cm) + 8); ctx.fillText('0', x0 - 4, cy(0) + 3); ctx.fillText(`−${cm}`, x0 - 4, cy(-cm)); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
    const t = mg.wind.map((w) => w.t);
    line({ t, v: mg.wind.map((w) => w.cross?.gustCrossKt ?? null) }, cy, '#f0a070', 1.3, [4, 3]);
    line({ t, v: mg.wind.map((w) => w.cross?.crossKt ?? null) }, cy, C.cross, 2.2);
    if (opt.crossLimitKt) { ctx.strokeStyle = '#c62828'; ctx.setLineDash([6, 3]); for (const s of [1, -1]) { ctx.beginPath(); ctx.moveTo(x0, cy(s * opt.crossLimitKt)); ctx.lineTo(x1, cy(s * opt.crossLimitKt)); ctx.stroke(); } ctx.setLineDash([]); }
    ctx.fillStyle = C.text; ctx.font = '9.5px system-ui, sans-serif'; ctx.textAlign = 'center';
    let lastR = ''; mg.wind.forEach((w, i) => { if (w.cross && w.cross.rwy !== lastR && (i % Math.max(1, Math.round(36 / (hourW / (w.res === '15 min' ? 4 : 1)))) === 0 || lastR === '')) { ctx.fillText(`RWY ${w.cross.rwy}`, Math.min(Math.max(X(w.t), x0 + 24), x1 - 24), y + ROWS.cross - 3); lastR = w.cross.rwy; } });
    ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
  }
  marksIn(y, y + ROWS.cross); y += ROWS.cross + GAP;

  // ---- temperature / dew point ----
  frame(ROWS.temp, '2 m T / Td', '°C');
  {
    const vals = [...mg.T.v, ...mg.Td.v].filter((v): v is number => v !== null);
    if (!vals.length) nodata(ROWS.temp, 'no data');
    else {
      const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
      const ty = (v: number) => y + ROWS.temp - 6 - ((v - lo) / Math.max(1, hi - lo)) * (ROWS.temp - 12);
      ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif'; ctx.fillText(String(hi), x0 - 4, ty(hi) + 8); ctx.fillText(String(lo), x0 - 4, ty(lo)); if (lo < 0 && hi > 0) { ctx.fillText('0', x0 - 4, ty(0) + 3); ctx.strokeStyle = '#7fb0e8'; ctx.beginPath(); ctx.moveTo(x0, ty(0)); ctx.lineTo(x1, ty(0)); ctx.stroke(); } ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
      line(mg.Td, ty, C.Td, 2, opt.highContrast ? [5, 3] : []); line(mg.T, ty, C.T, 2);
    }
  }
  marksIn(y, y + ROWS.temp); y += ROWS.temp + GAP;

  // ---- precipitation ----
  frame(ROWS.precip, 'Precipitation', 'mm / h');
  {
    const pm = Math.max(1, Math.ceil(Math.max(0, ...mg.precip.v.map((v) => v ?? 0))));
    mg.precip.t.forEach((t, i) => {
      const v = mg.precip.v[i]; if (v === null || v <= 0) return;
      const hh = (v / pm) * (ROWS.precip - 8);
      ctx.fillStyle = opt.highContrast ? hcPat.h3 : C.precip; ctx.fillRect(X(t) - hourW * 0.4, y + ROWS.precip - hh - 2, hourW * 0.8, hh);
      if (opt.highContrast) { ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(X(t) - hourW * 0.4 + 0.5, y + ROWS.precip - hh - 1.5, hourW * 0.8 - 1, hh - 1); }
    });
    ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif'; ctx.fillText(String(pm), x0 - 4, y + 10); ctx.fillText('0', x0 - 4, y + ROWS.precip); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
  }
  marksIn(y, y + ROWS.precip); y += ROWS.precip + GAP;

  // ---- freezing level ----
  frame(ROWS.fzl, 'Freezing level', 'ft AMSL');
  if (!mg.fzlFt.v.some((v) => v !== null)) nodata(ROWS.fzl, `not provided by ${fc.modelLabel}`);
  else {
    const fm = niceMax(Math.max(2000, ...mg.fzlFt.v.map((v) => v ?? 0)), [2000, 4000, 6000, 8000, 10000, 12000, 16000]);
    const fy = (v: number) => y + ROWS.fzl - 6 - (v / fm) * (ROWS.fzl - 12);
    ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif'; ctx.fillText(String(fm), x0 - 4, y + 10); ctx.fillText('0', x0 - 4, y + ROWS.fzl); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
    line(mg.fzlFt, fy, C.fzl, 2.2);
  }
  marksIn(y, y + ROWS.fzl); y += ROWS.fzl + GAP;

  // ---- visibility ----
  frame(ROWS.vis, 'Visibility', 'km');
  if (!mg.vis) nodata(ROWS.vis, `not provided by ${fc.modelLabel} (DWD stopped ICON visibility on 30 Nov 2026); IFS HRES also unavailable here`);
  else {
    const vm = niceMax(Math.max(5, ...mg.vis.series.v.map((v) => v ?? 0)), [5, 10, 20, 30, 50]);
    const vy = (v: number) => y + ROWS.vis - 6 - (Math.min(v, vm) / vm) * (ROWS.vis - 12);
    ctx.fillStyle = C.axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif'; ctx.fillText(String(vm), x0 - 4, y + 10); ctx.fillText('0', x0 - 4, y + ROWS.vis); ctx.textAlign = 'left'; ctx.font = '11px system-ui, sans-serif';
    line(mg.vis.series, vy, C.vis, 2.2, [], true);
    if (!mg.vis.own) { ctx.fillStyle = C.vis; ctx.font = 'bold 10px system-ui, sans-serif'; ctx.fillText(`from ${mg.vis.modelLabel}, run ${fmtUtcDateTime(mg.vis.runInitMs)} — not the selected model`, x0 + 6, y + 12); ctx.font = '11px system-ui, sans-serif'; }
  }
  marksIn(y, y + ROWS.vis);
  // mark labels
  ctx.fillStyle = '#c2185b'; ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center';
  // two marks (arrival / departure at a stop) sit close together: arrival to the left of its line, departure to the right
  opt.marks.forEach((m, k) => { if (m.ms < mg.startMs || m.ms > mg.endMs) return; ctx.textAlign = opt.marks.length === 2 ? (k === 0 ? 'right' : 'left') : 'center'; ctx.fillText(m.label, X(m.ms) + (opt.marks.length === 2 ? (k === 0 ? -3 : 3) : 0), 63); });
  ctx.restore();
}
