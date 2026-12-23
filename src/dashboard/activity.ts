import { dateKey, parseDate, toIsoDate, toDateParts } from "../shared/date";

export type ActivityHistory = Record<string, string[]>;

export function normalizeActivityHistory(raw: unknown): ActivityHistory {
  const history: ActivityHistory = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return history;
  for (const [date, paths] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !parseDate(date) || !Array.isArray(paths)) continue;
    const valid = [...new Set(paths.filter((p): p is string => typeof p === "string" && !!p.trim() && p.toLowerCase().endsWith(".md")))];
    if (valid.length) history[date] = valid;
  }
  return history;
}

export function recordActivity(history: ActivityHistory, path: string, date: string): boolean {
  if (!parseDate(date) || !path.toLowerCase().endsWith(".md")) return false;
  const paths = history[date] ?? (history[date] = []);
  if (paths.includes(path)) return false;
  paths.push(path);
  return true;
}

/** Initial metadata gives only creation and latest modification, never every past edit. */
export function seedActivity(history: ActivityHistory, files: Array<{path: string; ctime: number; mtime: number}>): void {
  for (const file of files) for (const timestamp of [file.ctime, file.mtime]) {
    if (!Number.isFinite(timestamp) || timestamp <= 0) continue;
    const date = toDateParts(new Date(timestamp));
    if (parseDate(toIsoDate(date))) recordActivity(history, file.path, toIsoDate(date));
  }
}

export function activityCounts(history: ActivityHistory, year: number, include: (path: string) => boolean = () => true): Map<number, number> {
  const counts = new Map<number, number>();
  for (const [iso, paths] of Object.entries(history)) {
    const date = parseDate(iso);
    if (!date || date.year !== year) continue;
    const count = new Set(paths.filter(include)).size;
    if (count) counts.set(dateKey(date), count);
  }
  return counts;
}

export function renameActivityPath(history: ActivityHistory, oldPath: string, newPath: string): boolean {
  let changed = false;
  for (const date of Object.keys(history)) {
    if (history[date].some(p => p === oldPath || p.startsWith(oldPath + "/"))) {
      history[date] = [...new Set(history[date].map(p => p === oldPath ? newPath : p.startsWith(oldPath + "/") ? newPath + p.slice(oldPath.length) : p))];
      changed = true;
    }
  }
  return changed;
}
