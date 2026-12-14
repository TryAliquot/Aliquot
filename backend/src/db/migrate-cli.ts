import "dotenv/config";
import { pgDb } from "./index";
import { migrate } from "./migrate";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const db = pgDb(url);
const applied = await migrate(db);
console.log(JSON.stringify({ event: "database_migrations_complete", applied }));
await db.close();
