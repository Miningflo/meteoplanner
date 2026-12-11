// Leaflet + OpenStreetMap route map: click to add a via point, drag markers, right-click a via point to remove it.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { sampleRoute } from '../geo/greatcircle';
import type { Waypoint } from '../geo/route';
import { RADAR_ATTRIBUTION, RADAR_MAX_NATIVE_ZOOM, radarTileUrl, type RadarMeta } from '../data/radar';

export class RouteMap {
  private map: L.Map;
  private line = L.polyline([], { color: '#c2185b', weight: 3 });
  private markers: L.Marker[] = [];
  private wps: Waypoint[] = [];
  private lastLen = 0;
  private radar: L.TileLayer | null = null;

  constructor(el: HTMLElement, private onChange: (w: Waypoint[]) => void) {
    this.map = L.map(el, { zoomControl: true }).setView([50.9, 5.3], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 14, attribution: '© OpenStreetMap contributors' }).addTo(this.map);
    this.line.addTo(this.map);
    this.map.on('click', (e: L.LeafletMouseEvent) => {
      if (this.wps.length < 2) return;
      const via: Waypoint = { name: `${e.latlng.lat.toFixed(2)},${e.latlng.lng.toFixed(2)}`, lat: +e.latlng.lat.toFixed(4), lon: +e.latlng.lng.toFixed(4) };
      this.wps = [...this.wps.slice(0, -1), via, this.wps[this.wps.length - 1]];
      this.draw(); this.onChange(this.wps);
    });
  }

  setRoute(wps: Waypoint[]) {
    this.wps = wps; this.draw();
    // re-centre when the number of points changes (route <-> single airport), not while dragging
    if (wps.length !== this.lastLen && wps.length >= 1) {
      if (wps.length === 1) this.map.setView([wps[0].lat, wps[0].lon], 9);
      else this.map.fitBounds(L.latLngBounds(wps.map((w) => [w.lat, w.lon] as [number, number])).pad(0.3));
    }
    this.lastLen = wps.length;
  }

  invalidate() { this.map.invalidateSize(); }

  /** Show radar frame `i` of `meta`, or remove the layer when `meta` is null. */
  setRadar(meta: RadarMeta | null, i = 0, opacity = 0.6) {
    if (!meta) { this.radar?.remove(); this.radar = null; return; }
    const f = meta.frames[Math.min(Math.max(i, 0), meta.frames.length - 1)];
    const url = radarTileUrl(meta.host, f.path);
    if (!this.radar) {
      this.radar = L.tileLayer(url, { opacity, maxNativeZoom: RADAR_MAX_NATIVE_ZOOM, maxZoom: 14, tileSize: 256, attribution: RADAR_ATTRIBUTION, zIndex: 5 }).addTo(this.map);
    } else this.radar.setUrl(url);
  }

  private draw() {
    this.markers.forEach((m) => m.remove());
    this.markers = this.wps.map((w, i) => {
      const last = i === this.wps.length - 1, end = i === 0 || last;
      const icon = L.divIcon({ className: '', iconSize: [0, 0], html: `<div style="transform:translate(-50%,-100%);white-space:nowrap;font:600 11px system-ui;background:${end ? '#14304d' : '#c2185b'};color:#fff;padding:2px 6px;border-radius:10px;border:1px solid #fff">${w.name}${w.stop ? ' ⬇ stop' : ''}</div>` });
      const m = L.marker([w.lat, w.lon], { draggable: true, icon }).addTo(this.map);
      m.on('dragend', () => {
        const p = m.getLatLng();
        this.wps = this.wps.map((x, k) => (k === i ? { name: `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`, lat: +p.lat.toFixed(4), lon: +p.lng.toFixed(4), ...(x.stop ? { stop: true } : {}) } : x));
        this.draw(); this.onChange(this.wps);
      });
      if (!end) m.on('contextmenu', () => { this.wps = this.wps.filter((_, k) => k !== i); this.draw(); this.onChange(this.wps); });
      return m;
    });
    const pts = this.wps.length >= 2 ? sampleRoute(this.wps, 5).map((p) => [p.lat, p.lon] as [number, number]) : [];
    this.line.setLatLngs(pts);
  }
}
