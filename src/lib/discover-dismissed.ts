const STORAGE_KEY = "drama-discover-dismissed";

export function getDismissedIds(): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return new Set(raw ? (JSON.parse(raw) as number[]) : []);
  } catch {
    return new Set();
  }
}

export function addDismissedId(id: number) {
  if (typeof window === "undefined") return;
  try {
    const next = new Set(getDismissedIds()).add(id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // localStorage unavailable — dismissal just won't persist this session
  }
}

export function resetDismissedIds() {
  localStorage.removeItem(STORAGE_KEY);
}
