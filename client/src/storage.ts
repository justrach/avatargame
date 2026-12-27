// Some embedded browsers block storage altogether. Keep settings and guest
// saves usable in this tab, and let callers warn when a write won't persist.
const temporary = new Map<string, string | null>();
export function readLocal(key: string) {
  if (temporary.has(key)) return temporary.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}
export function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    temporary.delete(key);
    return true;
  } catch {
    temporary.set(key, value);
    return false;
  }
}
