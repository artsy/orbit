import type { NextApiRequest, NextApiResponse } from "next"

import { prisma } from "lib/db"
import { getScheduleForRange } from "rotations/logic"
import { MyScheduleResponse, MyShift } from "rotations/types"
import { Action } from "system"
import {
  methodNotAllowed,
  requirePermission,
  requireUser,
  sendError,
} from "utils/api/handler"
import {
  serializeEngineer,
  serializeMember,
  serializeOverride,
  serializeRotation,
} from "utils/api/serialize"

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<MyScheduleResponse | { error: string }>
) {
  const user = await requireUser(req, res)
  if (!user) return

  if (req.method !== "GET") return methodNotAllowed(res)

  if (!requirePermission(res, user, "rotations", Action.read)) return

  const { start, end } = req.query

  if (typeof start !== "string" || typeof end !== "string") {
    return sendError(res, 400, "start and end query params are required")
  }

  const rangeStart = new Date(start)
  const rangeEnd = new Date(end)
  if (Number.isNaN(rangeStart.getTime()) || Number.isNaN(rangeEnd.getTime())) {
    return sendError(res, 400, "start and end must be valid ISO dates")
  }

  const { email } = user
  const engineer = email
    ? await prisma.engineer.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
      })
    : null
  if (!engineer) return res.status(200).json({ engineer: null, shifts: [] })

  const serializedEngineer = serializeEngineer(engineer)
  if (!engineer.active) {
    return res.status(200).json({ engineer: serializedEngineer, shifts: [] })
  }

  const overlapsRange = {
    startDate: { lte: rangeEnd },
    endDate: { gte: rangeStart },
  }

  const rotations = await prisma.rotation.findMany({
    where: {
      kind: "scheduled",
      OR: [
        { members: { some: { engineerId: engineer.id } } },
        {
          overrides: {
            some: { replacementEngineerId: engineer.id, ...overlapsRange },
          },
        },
      ],
    },
    include: {
      members: { orderBy: { position: "asc" }, include: { engineer: true } },
      // applyOverrides breaks same-timestamp ties by `id`, but the primary
      // tiebreak is "most recently created wins" — without an explicit order
      // here that's at the mercy of Postgres's row order.
      overrides: {
        where: overlapsRange,
        orderBy: { createdAt: "asc" },
        include: { replacementEngineer: true },
      },
    },
  })

  const shifts: MyShift[] = rotations.flatMap((rotation) => {
    const serializedRotation = serializeRotation(rotation)

    return getScheduleForRange(
      serializedRotation,
      rotation.members.map(serializeMember),
      rotation.overrides.map(serializeOverride),
      rangeStart,
      rangeEnd
    )
      .filter((entry) => entry.effectiveEngineerId === engineer.id)
      .map((entry) => ({
        rotationId: rotation.id,
        rotationName: rotation.name,
        timezone: rotation.timezone,
        periodStart: entry.periodStart,
        periodEnd: entry.periodEnd,
      }))
  })

  shifts.sort((a, b) => a.periodStart.localeCompare(b.periodStart))

  return res.status(200).json({ engineer: serializedEngineer, shifts })
}
