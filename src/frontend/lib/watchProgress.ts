/**
 * Per-device playback memory: where each title or episode was left, and the
 * viewer's volume/speed. Browser storage may be missing or blocked (private
 * windows, cleared data), so every access is optional and never throws.
 */
const PROGRESS_PREFIX = "mr:watch-progress:";
const PREFS_KEY = "mr:player-prefs";
const MAX_ENTRIES = 200;
/** Too early to be worth resuming, or close enough to the end to count as watched. */
const MIN_RESUME_S = 30;
const END_MARGIN_S = 90;

export interface SavedProgress { time: number; duration: number; updatedAt: number }
export interface PlayerPrefs { volume: number; muted: boolean; rate: number }

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

function read<T>(key: string): T | null {
  try { const value = storage()?.getItem(key); return value ? JSON.parse(value) as T : null; } catch { return null; }
}

function write(key: string, value: unknown) {
  try { storage()?.setItem(key, JSON.stringify(value)); } catch { /* full or blocked */ }
}

/** A saved position worth offering, or null. */
export function resumePoint(key: string): SavedProgress | null {
  const saved = read<SavedProgress>(PROGRESS_PREFIX + key);
  if (!saved || !Number.isFinite(saved.time) || !Number.isFinite(saved.duration)) return null;
  return saved.time >= MIN_RESUME_S && saved.time < saved.duration - END_MARGIN_S ? saved : null;
}

export function saveProgress(key: string, time: number, duration: number) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return;
  if (time >= duration - END_MARGIN_S) { clearProgress(key); return; }
  write(PROGRESS_PREFIX + key, { time: Math.floor(time), duration: Math.floor(duration), updatedAt: Date.now() });
  pruneProgress();
}

export function clearProgress(key: string) {
  try { storage()?.removeItem(PROGRESS_PREFIX + key); } catch { /* blocked */ }
}

function pruneProgress() {
  const store = storage();
  if (!store) return;
  try {
    const entries: Array<[string, number]> = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key?.startsWith(PROGRESS_PREFIX)) entries.push([key, read<SavedProgress>(key)?.updatedAt ?? 0]);
    }
    if (entries.length <= MAX_ENTRIES) return;
    entries.sort((a, b) => a[1] - b[1]).slice(0, entries.length - MAX_ENTRIES).forEach(([key]) => store.removeItem(key));
  } catch { /* blocked */ }
}

export function playerPrefs(): PlayerPrefs {
  const saved = read<Partial<PlayerPrefs>>(PREFS_KEY);
  const volume = typeof saved?.volume === "number" && saved.volume >= 0 && saved.volume <= 1 ? saved.volume : 1;
  const rate = typeof saved?.rate === "number" && saved.rate >= 0.25 && saved.rate <= 4 ? saved.rate : 1;
  return { volume, muted: saved?.muted === true, rate };
}

export function savePlayerPrefs(prefs: PlayerPrefs) { write(PREFS_KEY, prefs); }

export function formatClock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
