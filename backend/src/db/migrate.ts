import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./index";

const DIR = join(import.meta.dir, "migrations");

/** Applies db/migrations/NNN_name.sql in order, once each, under an advisory lock. */
export async function migrate(db: Db): Promise<string[]> {
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtext('aliquot:migrations'))");
    await q.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const done = new Set((await q.query<{ filename: string }>("SELECT filename FROM schema_migrations")).rows.map((r) => r.filename));
    const applied: string[] = [];
    for (const file of readdirSync(DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()) {
      if (done.has(file)) continue;
      await q.query(readFileSync(join(DIR, file), "utf8"));
      await q.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      applied.push(file);
    }
    return applied;
  });
}
