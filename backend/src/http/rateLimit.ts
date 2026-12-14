/** Fixed-window counter per key. In-process: one API instance per region in v1. */
export type RateLimiter = { take(key: string): boolean };

export function rateLimiter(perMinute: number, now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    take(key) {
      const t = now();
      const w = windows.get(key);
      if (!w || t - w.start >= 60_000) {
        windows.set(key, { start: t, count: 1 });
        if (windows.size > 50_000) {
          for (const [k, v] of windows) if (t - v.start >= 60_000) windows.delete(k);
        }
        return true;
      }
      if (w.count >= perMinute) return false;
      w.count++;
      return true;
    },
  };
}
