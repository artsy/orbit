import type { NextApiRequest, NextApiResponse } from "next"

import { prisma } from "lib/db"
import { getScheduleForRange } from "rotations/logic"
import { Action } from "system"
import {
  methodNotAllowed,
  requirePermission,
  requireUser,
  sendError,
} from "utils/api/handler"
import {
  serializeMembership,
  serializeOverride,
  serializeRotation,
} from "utils/api/serialize"
import { ScheduleResponse } from "rotations/types"

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ScheduleResponse | { error: string }>
) {
  const user = await requireUser(req, res)
  if (!user) return

  if (req.method !== "GET") return methodNotAllowed(res)

  if (!requirePermission(res, user, "rotations", Action.read)) return

  const rotationId = req.query.id as string
  const { start, end } = req.query

  if (typeof start !== "string" || typeof end !== "string") {
    return sendError(res, 400, "start and end query params are required")
  }

  const rangeStart = new Date(start)
  const rangeEnd = new Date(end)
  if (Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
    return sendError(res, 400, "start and end must be valid ISO dates")
  }

  const rotation = await prisma.rotation.findUnique({
    where: { id: rotationId },
  })
  if (!rotation) return sendError(res, 404, "Rotation not found")
  if (rotation.kind === "turn") {
    return sendError(res, 400, "turn-based rotation has no schedule")
  }

  const [versions, overrides] = await Promise.all([
    prisma.rotationMembership.findMany({
      where: { rotationId },
      orderBy: { effectiveFrom: "asc" },
    }),
    prisma.override.findMany({
      where: {
        rotationId,
        startDate: { lte: rangeEnd },
        endDate: { gte: rangeStart },
      },
      // applyOverrides breaks same-timestamp ties by `id`, but the primary
      // tiebreak is "most recently created wins" — without an explicit order
      // here that's at the mercy of Postgres's row order.
      orderBy: { createdAt: "asc" },
      include: { replacementEngineer: true },
    }),
  ])

  const serializedRotation = serializeRotation(rotation)
  const serializedVersions = versions.map(serializeMembership)
  const serializedOverrides = overrides.map(serializeOverride)

  const entries = getScheduleForRange(
    serializedRotation,
    serializedVersions,
    serializedOverrides,
    rangeStart,
    rangeEnd
  )

  return res.status(200).json({
    rotation: serializedRotation,
    versions: serializedVersions,
    entries,
  })
}
