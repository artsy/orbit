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

/** Records a version for every scheduled rotation the engineer belongs to. */
export async function recordMembershipVersionsForEngineer(
  client: PrismaClient | Prisma.TransactionClient,
  engineerId: string,
  now: Date
) {
  const memberships = await client.rotationMember.findMany({
    where: { engineerId, rotation: { kind: "scheduled" } },
    include: { rotation: true },
  })
  for (const { rotation } of memberships) {
    await recordMembershipVersion(client, rotation, now)
  }
}
