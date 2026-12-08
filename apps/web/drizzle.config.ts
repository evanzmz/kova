import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

const rootDir = path.resolve(__dirname, "../..");
config({ path: path.join(rootDir, ".env.local") });
config({ path: path.join(rootDir, ".env") });

export default defineConfig({
  out: "./drizzle",
  schema: "./src/db/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
