import type { Db, Queryable } from "./index";

/**
 * Local development only: real Postgres compiled to WASM, stored in a folder (DATABASE_URL=pglite:./.data/dev).
 * PGlite is a dev dependency, so production images never load it.
 */
export async function pgliteDb(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) (await import("node:fs")).mkdirSync(dir, { recursive: true });
  const pg = dir ? new PGlite(dir) : new PGlite();
  type Instance = InstanceType<typeof PGlite>;
  type Runner = { query: Instance["query"]; exec: Instance["exec"] };
  const wrap = (r: Runner): Queryable => ({
    async query(text, params) {
      if (params && params.length) return (await r.query(text, params)) as never;
      const results = await r.exec(text);
      return { rows: (results[results.length - 1]?.rows ?? []) as never[] };
    },
  });
  return { ...wrap(pg), tx: (fn) => pg.transaction((tx) => fn(wrap(tx as unknown as Runner))), close: () => pg.close() };
}
