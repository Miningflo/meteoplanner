// Skew-T / log-p diagram on Canvas 2D (own drawing layer).
import type { Column } from '../met/column';
import { dryAdiabatTempC, heightFtAt, soundingMarks, soundingPoints } from '../met/skewt';
import { drawBarb } from './chart';

export interface SoundingInput {
  title: string;
  subtitle: string;
  subtitle2: string;
  col: Column;
  groundM: number;
  plannedFt: number;
  /** word for the altitude mark: 'planned' on a route, 'reference' over one airport */
  plannedLabel?: string;
}

const C = { text: '#1c2733', axis: '#5b6b7b', grid: '#d6dde5', iso: '#c9d4df', zero: '#0b6bcb', dry: '#e2c9a8', T: '#c62828', Td: '#2e7d32', planned: '#c2185b', lcl: '#7b1fa2', ground: '#8a7a62' };

export const SKEWT_HEIGHT = 490;

export function drawSkewT(ctx: CanvasRenderingContext2D, W: number, H: number, inp: SoundingInput) {
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.font = '11px system-ui, sans-serif';
  const pts = soundingPoints(inp.col);
  const marks = soundingMarks(inp.col, inp.groundM, inp.plannedFt);
  ctx.fillStyle = C.text; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillText(inp.title, 6, 15);
  ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = C.axis; ctx.fillText(inp.subtitle, 6, 29); ctx.fillText(inp.subtitle2, 6, 42);
  if (pts.length < 2) { ctx.fillStyle = C.text; ctx.fillText('No pressure-level data for this column.', 20, 80); ctx.restore(); return; }

  const x0 = 40, x1 = W - 104, y0 = 62, y1 = H - 52, w = x1 - x0, h = y1 - y0;
  const psfc = marks.groundP ?? pts[0].p;
  const pB = Math.max(1000, Math.ceil((psfc + 5) / 50) * 50), pT = 600;
  const lnR = Math.log(pB / pT);
  // axis range from the temperature curve only: a very dry level (Td ≪ T) must not stretch the axis; its Td just runs off the left edge
  const Tmin = Math.floor((Math.min(...pts.map((p) => p.T)) - 15) / 10) * 10, span = 50;
  const X = (T: number, p: number) => x0 + ((T - Tmin) / span) * w * 0.45 + w * 0.55 * (Math.log(pB / p) / lnR);
  const Y = (p: number) => y0 + (Math.log(p / pT) / lnR) * h;

  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
  // dry adiabats
  ctx.strokeStyle = C.dry; ctx.lineWidth = 1;
  for (let th = 230; th <= 440; th += 10) {
    ctx.beginPath();
    for (let p = pB, first = true; p >= pT - 1e-6; p -= 10, first = false) { const x = X(dryAdiabatTempC(th, p), p), y = Y(p); if (first) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // isotherms
  for (let T = Tmin - 60; T <= Tmin + span; T += 10) {
    ctx.strokeStyle = T === 0 ? C.zero : C.iso; ctx.lineWidth = T === 0 ? 1.8 : 1;
    ctx.beginPath(); ctx.moveTo(X(T, pB), Y(pB)); ctx.lineTo(X(T, pT), Y(pT)); ctx.stroke();
  }
  // isobars
  ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
  for (let p = 1000; p >= pT; p -= 50) { ctx.beginPath(); ctx.moveTo(x0, Y(p)); ctx.lineTo(x1, Y(p)); ctx.stroke(); }
  // ground
  const yg = Y(psfc);
  ctx.fillStyle = 'rgba(138,122,98,0.35)'; ctx.fillRect(x0, yg, w, y1 - yg);
  ctx.strokeStyle = C.ground; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0, yg); ctx.lineTo(x1, yg); ctx.stroke();

  // marks: planned altitude, 0 °C level, LCL
  const hline = (p: number | undefined, color: string, dash: number[], label: string, dx = 4, right = false) => {
    if (p === undefined) return;
    const y = Y(p);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.6; ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = 'bold 10px system-ui, sans-serif';
    const lx = right ? x1 - dx : x0 + dx; ctx.textAlign = right ? 'right' : 'left';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(label, lx, y - 3); ctx.fillText(label, lx, y - 3); ctx.textAlign = 'left';
  };
  hline(marks.plannedP, C.planned, [8, 4], `${inp.plannedLabel ?? 'planned'} ${marks.plannedFt.toFixed(0)} ft`);
  hline(marks.zeroP, C.zero, [2, 3], `0 °C ${marks.zeroFt === undefined ? '' : marks.zeroFt.toFixed(0) + ' ft'}`, 4, true);
  hline(marks.lclP, C.lcl, [5, 3], `LCL ≈ ${marks.lclFtAmsl === undefined ? '' : marks.lclFtAmsl.toFixed(0) + ' ft'}`, w * 0.22);

  // curves
  const curve = (key: 'T' | 'Td', color: string) => {
    ctx.strokeStyle = color; ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.beginPath();
    let started = false;
    for (const p of pts) {
      const v = p[key];
      if (v === undefined) { started = false; continue; }
      const x = X(v, p.p), y = Y(p.p);
      if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
    }
    ctx.stroke();
    for (const p of pts) {
      const v = p[key]; if (v === undefined) continue;
      const x = X(v, p.p), y = Y(p.p);
      ctx.beginPath();
      if (p.surface) { ctx.rect(x - 3, y - 3, 6, 6); ctx.fillStyle = color; ctx.fill(); continue; }
      ctx.arc(x, y, 3.6, 0, 2 * Math.PI);
      if (p.native === false) { ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = color; ctx.stroke(); } else { ctx.fillStyle = color; ctx.fill(); }
    }
  };
  curve('Td', C.Td); curve('T', C.T);
  ctx.restore(); // clip

  // frame, axes
  ctx.strokeStyle = C.axis; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
  ctx.fillStyle = C.axis; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'right';
  for (let p = 1000; p >= pT; p -= 50) ctx.fillText(String(p), x0 - 4, Y(p) + 3);
  ctx.textAlign = 'center';
  for (let T = Tmin - 60; T <= Tmin + span; T += 10) {
    const xb = X(T, pB), xt = X(T, pT);
    if (xb >= x0 && xb <= x1) ctx.fillText(`${T}`, xb, y1 + 12);
    else if (xt >= x0 && xt <= x1) ctx.fillText(`${T}`, xt, y0 - 3);
  }
  ctx.textAlign = 'left'; ctx.fillText('°C', x1 - 14, y1 + 24); ctx.fillText('hPa', 6, y0 - 4);

  // right margin: height of each level in this column (own geopotential height), wind barbs
  ctx.textAlign = 'left';
  for (let p = 1000; p >= pT; p -= 50) {
    if (p > psfc) continue;
    const ft = heightFtAt(inp.col, p);
    if (ft === undefined) continue;
    ctx.fillStyle = C.axis; ctx.font = '10px system-ui, sans-serif';
    ctx.fillText(`${(ft / 1000).toFixed(1)}k ft`, x1 + 5, Y(p) + 3);
  }
  let lastY = Infinity;
  for (const p of pts) {
    if (p.u === undefined || p.v === undefined) continue;
    const y = Y(p.p);
    if (lastY - y < 26) continue;
    lastY = y;
    drawBarb(ctx, x1 + 74, y, Math.hypot(p.u, p.v), ((Math.atan2(-p.u, -p.v) * 180) / Math.PI + 360) % 360);
  }
  ctx.fillStyle = C.axis; ctx.font = '10px system-ui, sans-serif'; ctx.fillText('wind kt', x1 + 52, y0 - 3);

  // legend
  ctx.font = '10.5px system-ui, sans-serif'; ctx.fillStyle = C.text;
  ctx.fillText('● native level   ○ interpolated by the provider   ■ 2 m value', 6, H - 20);
  ctx.fillText('red T · green Td · tan dry adiabats (no moist adiabats)', 6, H - 6);
  ctx.restore();
}
