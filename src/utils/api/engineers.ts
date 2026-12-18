/**
 * Overrides store the names of the engineers they involve, since the
 * engineers may be deleted later. These look the names up at write time.
 */
import type { Prisma, PrismaClient } from "@prisma/client"

/** Engineer names by id. Ids with no engineer are left out. */
export async function engineerNames(
  client: PrismaClient | Prisma.TransactionClient,
  ids: (string | null | undefined)[]
): Promise<Map<string, string>> {
  const engineers = await client.engineer.findMany({
    where: { id: { in: ids.flatMap((id) => id ?? []) } },
    select: { id: true, name: true },
  })
  return new Map(engineers.map((engineer) => [engineer.id, engineer.name]))
}
