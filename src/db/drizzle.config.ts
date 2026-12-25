import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

dotenv.config();

const databaseUrl = (process.env.DATABASE_URL || "").trim();

if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set to your Supabase PostgreSQL connection string.");
}

const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./supabase/migrations",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials: {
    url: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  },
  verbose: true,
});
