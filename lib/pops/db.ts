import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { databaseConnectionOptions } from "@/lib/reading-river/database-connection.mjs";
import { getPrismaClient } from "@/lib/reading-river/db";

const globalForPops = globalThis as { popsPrisma?: PrismaClient };

/** The shared database is the transition path until a deployment sets a dedicated URL. */
export function getPopsDb() {
  const connectionString = process.env.POPS_DATABASE_URL;
  if (!connectionString) return getPrismaClient();
  return globalForPops.popsPrisma ??= new PrismaClient({
    adapter: new PrismaPg(databaseConnectionOptions(connectionString)),
  });
}

export type PopsDb = ReturnType<typeof getPopsDb>;
