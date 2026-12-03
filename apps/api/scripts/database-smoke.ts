import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "../src/generated/prisma/client.js";

config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("Set DATABASE_URL before running the database smoke check.");
}
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});
try {
  const [row] = await prisma.$queryRaw<{ value: number }[]>`SELECT 1 AS value`;
  if (row?.value !== 1) throw new Error("Unexpected smoke query result.");
  console.log("PostgreSQL smoke check passed.");
} finally {
  await prisma.$disconnect();
}
