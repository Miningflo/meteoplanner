// Time helpers: UTC with Europe/Brussels local time alongside.
export const LOCAL_ZONE = 'Europe/Brussels';
export type Zone = 'UTC' | typeof LOCAL_ZONE;

const pad = (n: number) => String(n).padStart(2, '0');

function partsIn(ms: number, zone: Zone) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o as { year: number; month: number; day: number; hour: number; minute: number };
}

/** Offset (zone − UTC) in ms at the instant `ms`. */
export function tzOffsetMs(ms: number, zone: Zone): number {
  if (zone === 'UTC') return 0;
  const p = partsIn(ms, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000;
}

/** Wall-clock time in `zone` (as y-m-d h:m) -> UTC ms. */
export function wallToUtc(y: number, mo: number, d: number, h: number, mi: number, zone: Zone): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - tzOffsetMs(guess, zone);
  t = guess - tzOffsetMs(t, zone); // re-check around DST changes
  return t;
}

/** "YYYY-MM-DDTHH:mm" (datetime-local value) interpreted in `zone`. */
export function parseInputValue(s: string, zone: Zone): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (!m) return undefined;
  return wallToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], zone);
}

export function toInputValue(ms: number, zone: Zone): string {
  const p = partsIn(ms, zone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export const fmtUtc = (ms: number): string => { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}Z`; };
export const fmtUtcDateTime = (ms: number): string => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${fmtUtc(ms)}`; };
export function fmtLocal(ms: number): string { const p = partsIn(ms, LOCAL_ZONE); return `${pad(p.hour)}:${pad(p.minute)}`; }
export function fmtLocalDateTime(ms: number): string { const p = partsIn(ms, LOCAL_ZONE); return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)} LT`; }

/** Tomorrow 09:00 Europe/Brussels as UTC ms. */
export function tomorrow0900Local(nowMs: number): number {
  const p = partsIn(nowMs, LOCAL_ZONE);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return wallToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 9, 0, LOCAL_ZONE);
}
