import { expect, test } from "bun:test";
import { migrate } from "../src/db/migrate";
import { testDb } from "./helpers/pglite";

test("migrations apply once and are idempotent", async () => {
  const db = await testDb();
  expect(await migrate(db)).toEqual([]);
  const t = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
  );
  expect(t.rows[0]!.n).toBeGreaterThanOrEqual(12);
  await db.close();
});
