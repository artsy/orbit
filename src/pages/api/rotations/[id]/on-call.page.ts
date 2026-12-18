import type { NextApiRequest, NextApiResponse } from "next"
import { addDays } from "date-fns"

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
  serializeEngineer,
  serializeMembership,
  serializeOverride,
  serializeRotation,
} from "utils/api/serialize"
import {
  Engineer,
  OnCallResponse,
  OnCallSlot,
  ScheduleEntry,
} from "rotations/types"

/**
 * Convenience endpoint: who is on call right now and who is next, with
 * overrides/swaps already applied. Saves callers (e.g. a Slack bot) from
 * fetching the whole schedule and doing the date math themselves.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<OnCallResponse | { error: string }>
) {
  const user = await requireUser(req, res)
  if (!user) return

  if (req.method !== "GET") return methodNotAllowed(res)

  if (!requirePermission(res, user, "rotations", Action.read)) return

  const rotationId = req.query.id as string

  const rotation = await prisma.rotation.findUnique({
    where: { id: rotationId },
  })
  if (!rotation) return sendError(res, 404, "Rotation not found")
  if (rotation.kind === "turn") {
    return sendError(res, 400, "turn-based rotation has no schedule")
  }

  const now = new Date()
  // A window that always contains the current period and the next one.
  const rangeEnd = addDays(now, Math.max(rotation.cadenceDays, 1) * 2 + 1)

  const [versions, overrides] = await Promise.all([
    prisma.rotationMembership.findMany({
      where: { rotationId },
      orderBy: { effectiveFrom: "asc" },
    }),
    prisma.override.findMany({
      where: {
        rotationId,
        startDate: { lte: rangeEnd },
        endDate: { gte: now },
      },
    }),
  ])

  const serializedRotation = serializeRotation(rotation)
  const serializedVersions = versions.map(serializeMembership)
  const serializedOverrides = overrides.map(serializeOverride)

  const entries = getScheduleForRange(
    serializedRotation,
    serializedVersions,
    serializedOverrides,
    now,
    rangeEnd
  )

  // The effective engineer may have left the list since (the change only
  // applies from the next period), so look them up by id.
  const engineers = await prisma.engineer.findMany({
    where: {
      id: {
        in: entries.flatMap((entry) => entry.effectiveEngineerId ?? []),
      },
    },
  })
  // A deleted engineer can still hold the period in progress, so fall back to
  // the name the version or override kept, as RotationSchedule does.
  const engineerById = new Map<string, Engineer>()
  const addDeleted = (id: string, name: string, createdAt: string) =>
    engineerById.set(id, {
      id,
      name: `Deleted engineer (${name})`,
      email: "",
      slackUserId: null,
      active: false,
      createdAt,
    })
  serializedVersions.forEach((version) =>
    version.entries.forEach(({ engineerId, name }) =>
      addDeleted(engineerId, name, version.createdAt)
    )
  )
  serializedOverrides.forEach((override) =>
    addDeleted(
      override.replacementEngineerId,
      override.replacementEngineerName,
      override.createdAt
    )
  )
  engineers.forEach((engineer) =>
    engineerById.set(engineer.id, serializeEngineer(engineer))
  )

  const toSlot = (entry: ScheduleEntry | undefined): OnCallSlot | null =>
    entry
      ? {
          engineer: entry.effectiveEngineerId
            ? (engineerById.get(entry.effectiveEngineerId) ?? null)
            : null,
          periodStart: entry.periodStart,
          periodEnd: entry.periodEnd,
        }
      : null

  const nowMs = now.getTime()
  const currentIndex = entries.findIndex(
    (entry) =>
      new Date(entry.periodStart).getTime() <= nowMs &&
      nowMs < new Date(entry.periodEnd).getTime()
  )

  const current = currentIndex === -1 ? undefined : entries[currentIndex]
  const next = currentIndex === -1 ? undefined : entries[currentIndex + 1]

  return res.status(200).json({ current: toSlot(current), next: toSlot(next) })
}
