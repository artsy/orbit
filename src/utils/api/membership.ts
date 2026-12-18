/**
 * Writes the membership version that makes the rotation's current member list
 * take effect from the next period. See `RotationMembership` in
 * prisma/schema.prisma and `nextVersion` in rotations/logic.
 */
import type { Prisma, PrismaClient, Rotation } from "@prisma/client"

import { nextVersion } from "rotations/logic"

import { serializeMembership, serializeRotation } from "./serialize"

// `client` is either the top-level `prisma` client or a `tx` from an existing
// `$transaction` callback, so the version is atomic with the change behind it.
export async function recordMembershipVersion(
  client: PrismaClient | Prisma.TransactionClient,
  rotation: Rotation,
  now: Date
) {
  if (rotation.kind !== "scheduled") return

  const [members, versions] = await Promise.all([
    client.rotationMember.findMany({
      where: { rotationId: rotation.id, engineer: { active: true } },
      orderBy: { position: "asc" },
      include: { engineer: true },
    }),
    client.rotationMembership.findMany({ where: { rotationId: rotation.id } }),
  ])

  const { effectiveFrom, indexOffset } = nextVersion({
    rotation: serializeRotation(rotation),
    versions: versions.map(serializeMembership),
    engineerIds: members.map((member) => member.engineerId),
    now,
  })
  const entries = members.map((member) => ({
    engineerId: member.engineerId,
    name: member.engineer.name,
  }))

  await client.rotationMembership.upsert({
    where: {
      rotationId_effectiveFrom: {
        rotationId: rotation.id,
        effectiveFrom: new Date(effectiveFrom),
      },
    },
    create: {
      rotationId: rotation.id,
      effectiveFrom: new Date(effectiveFrom),
      indexOffset,
      entries,
    },
    update: { indexOffset, entries },
  })
}

export async function scheduledRotationsOf(
  client: PrismaClient | Prisma.TransactionClient,
  engineerId: string
): Promise<Rotation[]> {
  const memberships = await client.rotationMember.findMany({
    where: { engineerId, rotation: { kind: "scheduled" } },
    include: { rotation: true },
  })
  return memberships.map(({ rotation }) => rotation)
}

/** Records a version for every scheduled rotation the engineer belongs to. */
export async function recordMembershipVersionsForEngineer(
  client: PrismaClient | Prisma.TransactionClient,
  engineerId: string,
  now: Date
) {
  for (const rotation of await scheduledRotationsOf(client, engineerId)) {
    await recordMembershipVersion(client, rotation, now)
  }
}

/** The rotations whose membership history or overrides involve the engineer. */
export async function rotationsListing(
  client: PrismaClient | Prisma.TransactionClient,
  engineerId: string
) {
  const [versions, overrides] = await Promise.all([
    client.rotationMembership.findMany({
      where: { entries: { array_contains: [{ engineerId }] } },
      select: { rotation: { select: { id: true, name: true } } },
    }),
    client.override.findMany({
      where: {
        OR: [
          { replacementEngineerId: engineerId },
          { originalEngineerId: engineerId },
        ],
      },
      select: { rotation: { select: { id: true, name: true } } },
    }),
  ])
  const byId = new Map(
    [...versions, ...overrides].map(({ rotation }) => [rotation.id, rotation])
  )
  return [...byId.values()]
}
