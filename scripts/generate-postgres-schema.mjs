import fs from "fs";
import path from "path";

const root = process.cwd();
const mysqlSchemaPath = path.join(root, "prisma", "schema.prisma");
const pgSchemaPath = path.join(root, "prisma", "schema.postgres.prisma");

const raw = fs.readFileSync(mysqlSchemaPath, "utf8");

let pg = raw.replace(
  /generator client \{[\s\S]*?\}/,
  `generator client {\n  provider = "prisma-client-js"\n  output   = "../node_modules/@prisma/postgres-client"\n}`
);

pg = pg.replace(
  /datasource db \{[\s\S]*?\}/,
  `datasource db {\n  provider  = "postgresql"\n  url       = env("SUPABASE_DATABASE_URL")\n  directUrl = env("SUPABASE_DIRECT_URL")\n}`
);

// Convert MySQL-specific @db.LongText to PostgreSQL @db.Text
pg = pg.replace(/@db\.LongText\b/g, "@db.Text");

const header = `// AUTO-GENERATED FROM prisma/schema.prisma via scripts/generate-postgres-schema.mjs\n// Do not edit manually; update prisma/schema.prisma and re-run db:sync-pg-schema.\n\n`;

fs.writeFileSync(pgSchemaPath, header + pg, "utf8");
console.log("Generated prisma/schema.postgres.prisma successfully.");
