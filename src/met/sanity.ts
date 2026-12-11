// Sanity checks on a forecast column. Violations are returned (never silently swallowed).
import type { Column } from './column';

export interface Issue {
  severity: 'error' | 'warn' | 'info';
  code: 'RH_RANGE' | 'Z_ORDER' | 'P_ORDER' | 'INVERSION' | 'TIME_RANGE' | 'WIND_MISSING' | 'DATA_MISSING';
  message: string;
}

/** Returns the issues of one column. `error` means the column must not be plotted. */
export function checkColumn(col: Column): Issue[] {
  const issues: Issue[] = [];
  const levels = col.nodes.filter((n) => n.kind === 'level' && Number.isFinite(n.z) && n.p !== undefined).sort((a, b) => (b.p as number) - (a.p as number));
  for (let i = 1; i < levels.length; i++) {
    if (!(levels[i].z > levels[i - 1].z)) {
      issues.push({ severity: 'error', code: 'Z_ORDER', message: `geopotential height not increasing upward: ${levels[i - 1].src} ${levels[i - 1].z.toFixed(0)} m → ${levels[i].src} ${levels[i].z.toFixed(0)} m` });
    }
  }
  for (const n of col.nodes) {
    if (n.RH !== undefined && (n.RH < -0.5 || n.RH > 100.5)) {
      issues.push({ severity: 'error', code: 'RH_RANGE', message: `RH ${n.RH.toFixed(1)} % outside 0–100 at ${n.src}` });
    }
  }
  const t = col.nodes.filter((n) => (n.kind === 'level' || n.kind === 'surface') && n.T !== undefined && Number.isFinite(n.z)).sort((a, b) => a.z - b.z);
  for (let i = 1; i < t.length; i++) {
    if ((t[i].T as number) > (t[i - 1].T as number) + 0.05) {
      issues.push({ severity: 'info', code: 'INVERSION', message: `inversion ${t[i - 1].src} (${(t[i - 1].T as number).toFixed(1)} °C) → ${t[i].src} (${(t[i].T as number).toFixed(1)} °C)` });
    }
  }
  return issues;
}
