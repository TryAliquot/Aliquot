import { log } from "../http/log";
import { confirmPayment, PayError, type PayDeps } from "../pay";
import { memoFor } from "../solana/build";
import * as repo from "../repo";

/** How long after a quote's expiry a transaction can still appear (the blockhash lives about 60–90 s). */
export const GRACE_SECONDS = 120;

/**
 * Finds payments whose browser closed before calling `confirm`: looks up recent signatures of each pending quote's
 * recipient and matches the quote's memo. Also marks receipts finalized. Reads only.
 */
export async function watchOnce(d: PayDeps): Promise<{ settled: number; finalized: number }> {
  const now = d.now();
  await repo.expireQuotes(d.db, now - GRACE_SECONDS);
  const quotes = await repo.watchableQuotes(d.db, now, GRACE_SECONDS);
  const byRecipient = new Map<string, repo.QuoteRow[]>();
  for (const q of quotes) byRecipient.set(q.recipient, [...(byRecipient.get(q.recipient) ?? []), q]);

  let settled = 0;
  for (const [recipient, qs] of byRecipient) {
    const sigs = await d.chain.signaturesFor(recipient as never, 50);
    for (const q of qs) {
      const hit = sigs.find((s) => !s.err && s.memo?.includes(memoFor(q.id)));
      if (!hit) continue;
      try {
        if (await confirmPayment(d, q.id, hit.signature)) settled++;
      } catch (e) {
        if (!(e instanceof PayError)) throw e;
        log("watcher_mismatch", { quote: q.id, code: e.code });
      }
    }
  }

  const open = await repo.unfinalizedReceipts(d.db, 100);
  const fin = await d.chain.finalized(open);
  const done = open.filter((_, i) => fin[i]);
  await repo.markFinalized(d.db, done);
  return { settled, finalized: done.length };
}

export function startWatcher(d: PayDeps, everyMs = 4_000): () => void {
  let stopped = false;
  let failures = 0;
  const loop = async () => {
    while (!stopped) {
      try {
        await watchOnce(d);
        failures = 0;
        await Bun.sleep(everyMs);
      } catch (e) {
        failures++;
        log("watcher_error", { failures, message: e instanceof Error ? e.message : String(e) });
        await Bun.sleep(Math.min(60_000, everyMs * 2 ** Math.min(failures, 4)));
      }
    }
  };
  void loop();
  return () => {
    stopped = true;
  };
}
