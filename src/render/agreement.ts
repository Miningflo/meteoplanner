// Model agreement view: small overlaid line plots, one line per model.
import { cloudPresenceDisagreement, spreadOf, type AgreementSeries } from '../met/agreement';
import type { ModelId } from '../data/models';
import { fmtLocal, fmtUtc, fmtUtcDateTime } from '../time';

interface Style { color: string; dash: number[]; marker: 'circle' | 'square' | 'triangle' | 'diamond' | 'cross' }
// one colour, one dash pattern and one marker per model, so the plot also works in black and white
export const MODEL_STYLE: Record<ModelId, Style> = {
  icon_d2: { color: '#0b4f9c', dash: [], marker: 'circle' },
  icon_eu: { color: '#00897b', dash: [7, 3], marker: 'square' },
  ecmwf_ifs025: { color: '#e65100', dash: [2, 3], marker: 'triangle' },
  meteofrance_arome_france: { color: '#7b1fa2', dash: [8, 3, 2, 3], marker: 'diamond' },
  knmi_harmonie_arome_europe: { color: '#6d4c41', dash: [12, 4], marker: 'cross' },
};

const ML = 64, MR = 16, PH = 84, GAP = 34;
export const agreementHeight = (nModels: number) => 46 + Math.ceil(nModels / 2) * 16 + 4 * (PH + GAP) + 14;

function marker(ctx: CanvasRenderingContext2D, kind: Style['marker'], x: number, y: number, r = 3.2) {
  ctx.beginPath();
  switch (kind) {
    case 'circle': ctx.arc(x, y, r, 0, 2 * Math.PI); break;
    case 'square': ctx.rect(x - r, y - r, 2 * r, 2 * r); break;
    case 'triangle': ctx.moveTo(x, y - r - 0.5); ctx.lineTo(x + r + 0.5, y + r); ctx.lineTo(x - r - 0.5, y + r); ctx.closePath(); break;
    case 'diamond': ctx.moveTo(x, y - r - 1); ctx.lineTo(x + r + 1, y); ctx.lineTo(x, y + r + 1); ctx.lineTo(x - r - 1, y); ctx.closePath(); break;
    case 'cross': ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); break;
  }
}

export interface AgreementOptions { cruiseFt: number; yMaxFt: number; depMs: number; highContrast?: boolean }

export function drawAgreement(ctx: CanvasRenderingContext2D, W: number, H: number, series: AgreementSeries[], opt: AgreementOptions) {
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  const hc = !!opt.highContrast;
  const ink = '#1c2733', axis = hc ? '#000' : '#5b6b7b', grid = hc ? '#bbb' : '#e1e7ee';
  ctx.font = 'bold 12px system-ui, sans-serif'; ctx.fillStyle = ink;
  const timeMode = series[0]?.xUnit === 'h';
  ctx.fillText(`Model agreement · ${timeMode ? 'start' : 'dep'} ${fmtUtc(opt.depMs)} (${fmtLocal(opt.depMs)} LT) · ${timeMode ? 'reference altitude' : 'cruise'} ${opt.cruiseFt.toFixed(0)} ft · cloud: ${series[0]?.cloudMode ?? ''}`, 6, 15);
  ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = axis;
  ctx.fillText('Disagreement between models is information: where the lines separate, treat the forecast as uncertain.', 6, 30);

  // legend (two columns)
  const colW = (W - 12) / 2;
  series.forEach((s, i) => {
    const st = MODEL_STYLE[s.model], x = 6 + (i % 2) * colW, y = 46 + Math.floor(i / 2) * 16;
    ctx.strokeStyle = hc ? '#000' : st.color; ctx.fillStyle = hc ? '#000' : st.color; ctx.lineWidth = 2; ctx.setLineDash(st.dash);
    ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x + 28, y - 3); ctx.stroke(); ctx.setLineDash([]);
    marker(ctx, st.marker, x + 14, y - 3); if (st.marker === 'cross') ctx.stroke(); else ctx.fill();
    ctx.fillStyle = ink; ctx.font = '11px system-ui, sans-serif';
    const top = s.topDataFt < opt.yMaxFt ? ` · data only up to ${(Math.round(s.topDataFt / 100) * 100).toLocaleString('en-GB')} ft` : '';
    ctx.fillText(`${s.label} · run ${fmtUtcDateTime(s.runInitMs).slice(5)}${top}`, x + 34, y);
  });

  const x0 = ML, x1 = W - MR, total = Math.max(...series.map((s) => s.d[s.d.length - 1] ?? 0), 1);
  const X = (d: number) => x0 + (d / total) * (x1 - x0);
  let y = 46 + Math.ceil(series.length / 2) * 16 + 22;

  interface Panel { title: string; unit: string; get: (s: AgreementSeries) => (number | null)[]; lo: number; hi: number; step: number; fmt?: (v: number) => string; note?: (all: (number | null)[][]) => string; terrain?: boolean; marks?: number[] }
  const cloudDis = cloudPresenceDisagreement(series);
  const panels: Panel[] = [
    { title: 'Cloud base', unit: 'ft AMSL', get: (s) => s.cloudBaseFt, lo: 0, hi: opt.yMaxFt, step: 2000, terrain: true,
      note: (all) => { const sp = spreadOf(all); return `${sp.mean === null ? 'one model only' : `mean spread ${Math.round(sp.mean / 50) * 50} ft (max ${Math.round((sp.max ?? 0) / 50) * 50})`} · cloud vs clear disagree at ${cloudDis.disagree} of ${cloudDis.samples} points`; } },
    { title: 'Freezing level (0 °C)', unit: 'ft AMSL', get: (s) => s.freezingFt, lo: 0, hi: opt.yMaxFt, step: 2000, terrain: true, marks: [opt.cruiseFt],
      note: (all) => { const sp = spreadOf(all); return sp.mean === null ? 'one model only' : `mean spread ${Math.round(sp.mean / 50) * 50} ft (max ${Math.round((sp.max ?? 0) / 50) * 50})`; } },
    { title: `Wind speed at ${timeMode ? 'reference' : 'cruise'} altitude`, unit: 'kt', get: (s) => s.windKt, lo: 0, hi: 0, step: 10,
      note: (all) => { const sp = spreadOf(all); return sp.mean === null ? 'one model only' : `mean spread ${sp.mean.toFixed(1)} kt (max ${(sp.max ?? 0).toFixed(1)})`; } },
    timeMode
      ? { title: 'Temperature at reference altitude', unit: '°C', get: (s) => s.tempC, lo: 0, hi: 0, step: 5,
          note: (all) => { const sp = spreadOf(all); return sp.mean === null ? 'one model only' : `mean spread ${sp.mean.toFixed(1)} °C (max ${(sp.max ?? 0).toFixed(1)})`; } }
      : { title: 'Along-track wind at cruise altitude', unit: 'kt, + tail / − head', get: (s) => s.tailKt, lo: 0, hi: 0, step: 10,
          note: (all) => { const sp = spreadOf(all); return sp.mean === null ? 'one model only' : `mean spread ${sp.mean.toFixed(1)} kt (max ${(sp.max ?? 0).toFixed(1)})`; } },
  ];

  for (const [pi, p] of panels.entries()) {
    const all = series.map(p.get);
    const vals = all.flat().filter((v): v is number => v !== null);
    let lo = p.lo, hi = p.hi;
    // cloud base and freezing level autoscale to the data (a 0–12 000 ft axis hides differences of a few hundred feet)
    if (pi < 2 && vals.length) {
      const mx = Math.max(...vals), mn = Math.min(...vals), pad = pi === 0 ? 500 : 400;
      lo = pi === 0 ? 0 : Math.max(0, Math.floor((mn - pad) / 500) * 500);
      hi = Math.min(opt.yMaxFt, Math.max(pi === 0 ? 4000 : lo + 1000, Math.ceil((mx + pad) / 500) * 500));
    }
    if (pi === 2 || (pi === 3 && !timeMode)) { lo = Math.min(0, Math.floor(Math.min(0, ...vals) / 10) * 10); hi = Math.max(lo + 20, Math.ceil(Math.max(10, ...vals) / 10) * 10); if (pi === 3) lo = Math.min(lo, -10); }
    if (pi === 3 && timeMode && vals.length) { lo = Math.floor((Math.min(...vals) - 2) / 5) * 5; hi = Math.max(lo + 10, Math.ceil((Math.max(...vals) + 2) / 5) * 5); }
    const Y = (v: number) => y + PH - ((v - lo) / (hi - lo)) * PH;
    ctx.font = 'bold 11px system-ui, sans-serif'; ctx.fillStyle = ink; ctx.fillText(p.title, x0, y - 8);
    const tw = ctx.measureText(p.title).width; ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = axis; ctx.fillText(p.unit, x0 + tw + 6, y - 8);
    ctx.textAlign = 'right'; ctx.fillStyle = ink; ctx.fillText(p.note?.(all) ?? '', x1, y - 8); ctx.textAlign = 'left';
    // grid + y labels
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.fillStyle = axis; ctx.textAlign = 'right'; ctx.font = '10px system-ui, sans-serif';
    const step = pi < 2 ? ([250, 500, 1000, 2000].find((x) => (hi - lo) / x <= 6) ?? 2000) : (hi - lo) > 60 ? 20 : 10;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { ctx.beginPath(); ctx.moveTo(x0, Math.round(Y(v)) + 0.5); ctx.lineTo(x1, Math.round(Y(v)) + 0.5); ctx.stroke(); ctx.fillText((v || 0).toLocaleString('en-GB'), x0 - 4, Y(v) + 3); }
    ctx.textAlign = 'left';
    if (pi === 3 && lo <= 0 && hi >= 0) { ctx.strokeStyle = axis; ctx.beginPath(); ctx.moveTo(x0, Y(0)); ctx.lineTo(x1, Y(0)); ctx.stroke(); }
    ctx.strokeStyle = axis; ctx.strokeRect(x0 + 0.5, y + 0.5, x1 - x0, PH);
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y, x1 - x0, PH); ctx.clip();
    // terrain under the track (of the first model: identical for all)
    if (p.terrain && series[0]) {
      ctx.fillStyle = hc ? '#ccc' : 'rgba(120,98,70,0.45)'; ctx.beginPath(); ctx.moveTo(X(series[0].d[0]), Y(lo));
      series[0].d.forEach((d, i) => ctx.lineTo(X(d), Y(series[0].terrainFt[i])));
      ctx.lineTo(X(series[0].d[series[0].d.length - 1]), Y(lo)); ctx.closePath(); ctx.fill();
    }
    for (const m of p.marks ?? []) { ctx.strokeStyle = '#c2185b'; ctx.setLineDash([6, 3]); ctx.beginPath(); ctx.moveTo(x0, Y(m)); ctx.lineTo(x1, Y(m)); ctx.stroke(); ctx.setLineDash([]); }
    // lines
    series.forEach((s, si) => {
      const st = MODEL_STYLE[s.model], v = all[si];
      ctx.strokeStyle = hc ? '#000' : st.color; ctx.fillStyle = hc ? '#000' : st.color; ctx.lineWidth = hc ? 2.2 : 1.9; ctx.setLineDash(st.dash); ctx.lineJoin = 'round';
      ctx.beginPath(); let started = false;
      v.forEach((val, i) => { if (val === null) { started = false; return; } const xx = X(s.d[i]), yy = Y(val); if (started) ctx.lineTo(xx, yy); else { ctx.moveTo(xx, yy); started = true; } });
      ctx.stroke(); ctx.setLineDash([]);
      v.forEach((val, i) => { if (val === null || i % 2) return; marker(ctx, st.marker, X(s.d[i]), Y(val)); if (st.marker === 'cross') ctx.stroke(); else ctx.fill(); });
      // cloud base panel: ticks along the top where this model has NO cloud
      if (pi === 0) v.forEach((val, i) => { if (val === null) { ctx.fillRect(X(s.d[i]) - 1.5, y + 2 + si * 4, 3, 3); } });
    });
    ctx.restore();
    if (pi === 0) { ctx.fillStyle = axis; ctx.font = '9.5px system-ui, sans-serif'; ctx.fillText('small squares on top = no cloud below the chart top (one row per model)', x0 + 4, y + PH + 11); }
    if (pi === 1) { ctx.fillStyle = '#c2185b'; ctx.font = '9.5px system-ui, sans-serif'; ctx.fillText('pink dashed = cruise altitude', x0 + 4, y + PH + 11); }
    y += PH + GAP;
  }
  // distance axis
  ctx.fillStyle = axis; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
  const stepNM = (timeMode ? [1, 2, 3, 6, 12, 24] : [5, 10, 20, 25, 50, 100]).find((s) => ((x1 - x0) * s) / total >= 60) ?? 100;
  for (let d = 0; d <= total + 1e-6; d += stepNM) ctx.fillText(timeMode ? `+${d.toFixed(0)}h` : `${d.toFixed(0)}`, X(d), H - 2);
  ctx.textAlign = 'right'; if (!timeMode) ctx.fillText('NM', x0 - 6, H - 2); ctx.textAlign = 'left';
  ctx.restore();
}
