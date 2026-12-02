import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseFilePath } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createClient() {
  // fileMustExist: never let better-sqlite3 create a new, empty library when
  // DATABASE_URL points at the wrong place.
  const adapter = new PrismaBetterSqlite3({ url: databaseFilePath(), fileMustExist: true });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
