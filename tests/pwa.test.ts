import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

const pub = (f: string) => new URL(`../public/${f}`, import.meta.url);
const manifest = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8')) as {
  name: string; short_name: string; start_url: string; scope: string; display: string; background_color: string; theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
};

describe('PWA manifest', () => {
  it('has the fields an installable app needs, with relative URLs (works from any GitHub Pages sub-path)', () => {
    expect(manifest.name).toBe('Meteo Planner');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./'); expect(manifest.scope).toBe('./');
    for (const c of [manifest.background_color, manifest.theme_color]) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it('icons exist, include 192 and 512 px and a maskable one', () => {
    for (const i of manifest.icons) { expect(existsSync(pub(i.src))).toBe(true); expect(i.src.startsWith('/')).toBe(false); }
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192'); expect(sizes).toContain('512x512');
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
    // PNG signature + declared size
    for (const i of manifest.icons) {
      const b = readFileSync(pub(i.src));
      expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`).toBe(i.sizes);
    }
  });
});

describe('service worker source', () => {
  const sw = readFileSync(pub('sw.js'), 'utf8');
  const code = sw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // comments may mention the APIs, the code must not
  it('only handles same-origin GET requests and never caches the weather APIs', () => {
    expect(sw).toContain("req.method !== 'GET'");
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(code).not.toMatch(/open-meteo|aviationweather|rainviewer|openstreetmap/i);
  });
  it('has a build placeholder for per-deploy cache names, and precaches existing files only', () => {
    expect(sw).toContain('__BUILD__');
    for (const f of ['manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png']) expect(existsSync(pub(f))).toBe(true);
  });
});
