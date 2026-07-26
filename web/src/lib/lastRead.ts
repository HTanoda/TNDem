const KEY = "tndem-last-read-v1";

type Map = Record<string, string>;

function load(): Map {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Map;
  } catch {
    return {};
  }
}

function save(m: Map): void {
  localStorage.setItem(KEY, JSON.stringify(m));
}

export function getLastRead(caseId: string): string | null {
  return load()[caseId] ?? null;
}

export function markRead(caseId: string, at: string): void {
  const m = load();
  if (!m[caseId] || m[caseId] < at) {
    m[caseId] = at;
    save(m);
  }
}
