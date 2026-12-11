// Draws the app icons with headless Chromium (playwright-core is NOT a project dependency: `npm i --no-save playwright-core`).
// Usage: node scripts/make-icons.mjs <path to chromium executable>
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const exe = process.argv[2];
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setContent('<canvas id="c"></canvas>');
async function icon(size, maskable) {
  return p.evaluate(([S, mask]) => {
    const c = document.getElementById('c'); c.width = c.height = S; const g = c.getContext('2d');
    const k = S / 512, pad = mask ? 0 : 0;
    g.fillStyle = '#14304d';
    if (mask) g.fillRect(0, 0, S, S); else { const r = 96 * k; g.beginPath(); g.roundRect(pad, pad, S - 2 * pad, S - 2 * pad, r); g.fill(); }
    const s = mask ? 0.78 : 1, o = (S - S * s) / 2;             // maskable: keep the artwork inside the safe zone
    g.save(); g.translate(o, o); g.scale(s, s);
    // cloud: three circles on a rounded base
    g.fillStyle = '#fff';
    for (const [cx, cy, r] of [[185, 275, 58], [262, 222, 82], [345, 272, 62]]) { g.beginPath(); g.arc(cx * k, cy * k, r * k, 0, 2 * Math.PI); g.fill(); }
    g.beginPath(); g.roundRect(150 * k, 270 * k, 252 * k, 64 * k, 32 * k); g.fill();
    // 0 °C line (red dotted) and flight path (pink)
    g.strokeStyle = '#ff6b6b'; g.lineWidth = 16 * k; g.lineCap = 'round'; g.setLineDash([2 * k, 30 * k]);
    g.beginPath(); g.moveTo(70 * k, 372 * k); g.lineTo(442 * k, 372 * k); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#ff4fa3'; g.lineWidth = 14 * k; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(70 * k, 430 * k); g.lineTo(170 * k, 400 * k); g.lineTo(342 * k, 400 * k); g.lineTo(442 * k, 440 * k); g.stroke();
    g.restore();
    return c.toDataURL('image/png').split(',')[1];
  }, [size, maskable]);
}
for (const [name, size, mask] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true], ['apple-touch-icon.png', 180, false]]) {
  writeFileSync(new URL(`../public/icons/${name}`, import.meta.url), Buffer.from(await icon(size, mask), 'base64'));
  console.log('wrote', name);
}
await b.close();
