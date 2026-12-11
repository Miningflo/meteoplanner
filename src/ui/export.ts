// PNG export: the displayed canvases plus a footer with the planning-aid disclaimer and the data attribution,
// so an exported image can never be mistaken for an official briefing.
export const DISCLAIMER = 'Planning aid only — not an official briefing. Check GAMET, LL SIGWX, TAF/METAR, AIRMET/SIGMET via skeyes.';

const slug = (s: string) => s.trim().replace(/[\s>→;]+/g, '-').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[-_]+|[-_]+$/g, '');

/** meteoplanner_<kind>_<route>_<yyyymmddThhmmZ>_<model>.png */
export function pngFilename(kind: string, route: string, depMs: number, model: string): string {
  const d = new Date(depMs);
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}Z`;
  return `meteoplanner_${slug(kind)}_${slug(route)}_${stamp}_${slug(model)}.png`;
}

export type Layout = 'single' | 'vertical' | 'horizontal';

/**
 * Put one or several canvases on a white sheet with the footer. `cssWidth` of the first canvas gives the device
 * pixel ratio so that the footer text has the same size relative to the charts.
 */
export function composite(canvases: HTMLCanvasElement[], layout: Layout, info: string, cssWidthOfFirst?: number): HTMLCanvasElement {
  const scale = cssWidthOfFirst ? canvases[0].width / cssWidthOfFirst : window.devicePixelRatio || 1;
  const gap = Math.round(8 * scale), footerH = Math.round(44 * scale);
  const horizontal = layout === 'horizontal';
  const w = horizontal ? canvases.reduce((a, c) => a + c.width, 0) + gap * (canvases.length - 1) : Math.max(...canvases.map((c) => c.width));
  const h = (horizontal ? Math.max(...canvases.map((c) => c.height)) : canvases.reduce((a, c) => a + c.height, 0) + gap * (canvases.length - 1)) + footerH;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const g = out.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  let x = 0, y = 0;
  for (const c of canvases) { g.drawImage(c, x, y); if (horizontal) x += c.width + gap; else y += c.height + gap; }
  g.fillStyle = '#000'; g.font = `bold ${Math.round(12 * scale)}px system-ui, sans-serif`;
  g.fillText(DISCLAIMER, Math.round(8 * scale), h - footerH + Math.round(17 * scale));
  g.font = `${Math.round(10.5 * scale)}px system-ui, sans-serif`; g.fillStyle = '#333';
  g.fillText(`${info} · Weather data by Open-Meteo.com (CC BY 4.0)`, Math.round(8 * scale), h - footerH + Math.round(34 * scale));
  return out;
}

export function downloadCanvas(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('could not create the PNG')); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve();
    }, 'image/png');
  });
}
