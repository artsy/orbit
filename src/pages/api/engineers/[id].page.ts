import type { NextApiRequest, NextApiResponse } from "next"

import { prisma } from "lib/db"
import { Action } from "system"
import {
  methodNotAllowed,
  requirePermission,
  requireUser,
  sendError,
} from "utils/api/handler"
import { serializeEngineer } from "utils/api/serialize"
import { recordEvent } from "utils/api/events"
import {
  recordMembershipVersion,
  recordMembershipVersionsForEngineer,
  rotationsListing,
  scheduledRotationsOf,
} from "utils/api/membership"
import {
  DeleteEngineerConflict,
  Engineer,
  UpdateEngineerBody,
} from "rotations/types"

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<Engineer | DeleteEngineerConflict | { error: string }>
) {
  const user = await requireUser(req, res)
  if (!user) return

  if (!requirePermission(res, user, "engineers", Action.manage)) return

  const id = req.query.id as string

  switch (req.method) {
    case "PATCH": {
      const body = req.body as UpdateEngineerBody

      const existing = await prisma.engineer.findUnique({ where: { id } })
      if (!existing) return sendError(res, 404, "Engineer not found")

      const engineer = await prisma.$transaction(async (tx) => {
        const updated = await tx.engineer.update({
          where: { id },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.email !== undefined ? { email: body.email } : {}),
            ...(body.slackUserId !== undefined
              ? { slackUserId: body.slackUserId }
              : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
          },
        })
        if (updated.active !== existing.active) {
          await recordMembershipVersionsForEngineer(tx, id, new Date())
        }
        await recordEvent(tx, {
          action: "engineer.updated",
          actorEmail: user.email as string,
          summary: `Updated engineer ${updated.name}`,
        })
        return updated
      })
      return res.status(200).json(serializeEngineer(engineer))
    }

    case "DELETE": {
      const existing = await prisma.engineer.findUnique({ where: { id } })
      if (!existing) return sendError(res, 404, "Engineer not found")

      // Past schedules keep listing a deleted engineer, so ask first.
      if (req.query.force !== "true") {
        const rotations = await rotationsListing(prisma, id)
        if (rotations.length > 0) {
          const names = rotations.map((rotation) => rotation.name).join(", ")
          return res.status(409).json({
            error: `${existing.name} is in the schedule history of ${names}. Deleting keeps that history and shows them as a deleted engineer.`,
            rotations,
          })
        }
      }

      // Hard delete. Remove dependent rows first to avoid FK violations:
      // overrides this engineer covers are dropped, the originalEngineer
      // snapshot is nulled where it pointed at them, and their rotation and
      // team memberships are removed.
      const engineer = await prisma.$transaction(async (tx) => {
        await tx.override.deleteMany({ where: { replacementEngineerId: id } })
        await tx.override.updateMany({
          where: { originalEngineerId: id },
          data: { originalEngineerId: null },
        })
        const rotations = await scheduledRotationsOf(tx, id)
        await tx.rotationMember.deleteMany({ where: { engineerId: id } })
        for (const rotation of rotations) {
          await recordMembershipVersion(tx, rotation, new Date())
        }
        await tx.teamMember.deleteMany({ where: { engineerId: id } })
        const deleted = await tx.engineer.delete({ where: { id } })

        await recordEvent(tx, {
          action: "engineer.deleted",
          actorEmail: user.email as string,
          summary: `Deleted engineer ${existing.name} (${existing.email})`,
        })

        return deleted
      })
      return res.status(200).json(serializeEngineer(engineer))
    }

    default:
      return methodNotAllowed(res)
  }
}
