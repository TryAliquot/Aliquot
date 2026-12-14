import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Db, Queryable } from "../../src/db";
import { migrate } from "../../src/db/migrate";

type Runner = Pick<PGlite | Transaction, "query" | "exec">;

/** pg runs a parameterless query as a simple (multi-statement) query; PGlite needs exec for that. */
function wrap(r: Runner): Queryable {
  return {
    async query(text, params) {
      if (params && params.length) return (await r.query(text, params)) as never;
      const results = await r.exec(text);
      return { rows: (results[results.length - 1]?.rows ?? []) as never[] };
    },
  };
}

/** A fresh, migrated in-memory Postgres per call. */
export async function testDb(): Promise<Db> {
  const pg = new PGlite();
  const db: Db = { ...wrap(pg), tx: (fn) => pg.transaction((tx) => fn(wrap(tx))), close: () => pg.close() };
  await migrate(db);
  return db;
}
