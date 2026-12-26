import type { Db } from "../../src/db";
import { migrate } from "../../src/db/migrate";
import { pgliteDb } from "../../src/db/pglite";

/** A fresh, migrated in-memory Postgres per call. */
export async function testDb(): Promise<Db> {
  const db = await pgliteDb("");
  await migrate(db);
  return db;
}
