import type { Prisma } from "@/generated/prisma/client";

/** Move one active watchlist title to index zero without disturbing the others. */
export async function moveToTopOfQueue(tx: Prisma.TransactionClient, id: string) {
  const where = { status: "PLAN_TO_WATCH" as const, removedAt: null };
  // Take the write lock before inspecting the queue, including across requests.
  const target = await tx.drama.updateMany({
    where: { ...where, id },
    data: { sortOrder: 0 },
  });
  if (target.count !== 1) throw new Error("Only active watchlist titles can be prioritized");
  await tx.drama.updateMany({
    where: { ...where, id: { not: id } },
    data: { sortOrder: { increment: 1 } },
  });
}
