// IndexedDB cache with an in-memory fallback (tests / private mode).
const DB = 'meteoplanner', STORE = 'cache';
const MAX_AGE_MS = 3 * 24 * 3600 * 1000;

interface Entry { key: string; at: number; value: unknown }
const mem = new Map<string, Entry>();

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  if (!db) return mem.get(key)?.value as T | undefined;
  return new Promise((resolve) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve((r.result as Entry | undefined)?.value as T | undefined);
    r.onerror = () => resolve(undefined);
  });
}

export async function cachePut(key: string, value: unknown): Promise<void> {
  const entry: Entry = { key, at: Date.now(), value };
  const db = await open();
  if (!db) { mem.set(key, entry); return; }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/** Drop entries older than 3 days. */
export async function cachePrune(): Promise<void> {
  const db = await open();
  if (!db) return;
  const tx = db.transaction(STORE, 'readwrite');
  const st = tx.objectStore(STORE);
  const cur = st.openCursor();
  cur.onsuccess = () => {
    const c = cur.result;
    if (!c) return;
    if (Date.now() - (c.value as Entry).at > MAX_AGE_MS) c.delete();
    c.continue();
  };
}

/** Small stable hash (FNV-1a) of a string, hex. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
