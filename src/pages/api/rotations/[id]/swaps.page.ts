import crypto from "crypto"

import type { NextApiRequest, NextApiResponse } from "next"

import { prisma } from "lib/db"
import { buildSwap } from "rotations/logic"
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
import { recordEvent } from "utils/api/events"
import { engineerNames } from "utils/api/engineers"
import { CreateSwapBody, Override } from "rotations/types"

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<Override[] | { error: string }>
) {
  const user = await requireUser(req, res)
  if (!user) return

  if (req.method !== "POST") return methodNotAllowed(res)

  if (!requirePermission(res, user, "overrides", Action.manage)) return

  const rotationId = req.query.id as string

  const body = req.body as Partial<CreateSwapBody>
  if (
    !body?.engineerAId ||
    !body?.engineerBId ||
    !body?.dateA ||
    !body?.dateB
  ) {
    return sendError(
      res,
      400,
      "engineerAId, engineerBId, dateA, and dateB are required"
    )
  }

  const dateA = new Date(body.dateA)
  const dateB = new Date(body.dateB)
  if (Number.isNaN(dateA.getTime()) || Number.isNaN(dateB.getTime())) {
    return sendError(res, 400, "dateA and dateB must be valid ISO dates")
  }

  const rotation = await prisma.rotation.findUnique({
    where: { id: rotationId },
  })
  if (!rotation) return sendError(res, 404, "Rotation not found")
  if (rotation.kind === "turn") {
    return sendError(res, 400, "turn-based rotation has no swaps")
  }

  const versions = await prisma.rotationMembership.findMany({
    where: { rotationId },
  })

  // Needed so the swap is validated (and its `originalEngineerId` recorded)
  // against who is *actually* on call, not just the base round-robin — this
  // is what lets a swap chain correctly off an earlier override/swap.
  const existingOverrides = await prisma.override.findMany({
    where: { rotationId },
    orderBy: { createdAt: "asc" },
  })

  const serializedRotation = serializeRotation(rotation)
  const swapGroupId = crypto.randomUUID()

  const result = buildSwap({
    rotation: serializedRotation,
    versions: versions.map(serializeMembership),
    overrides: existingOverrides.map(serializeOverride),
    engineerAId: body.engineerAId,
    engineerBId: body.engineerBId,
    dateA,
    dateB,
    swapGroupId,
  })

  if (!result.ok) return sendError(res, 400, result.error)

  const [overrideForA, overrideForB] = result.overrides

  const names = await engineerNames(prisma, [
    body.engineerAId,
    body.engineerBId,
  ])
  const nameA = names.get(body.engineerAId)
  const nameB = names.get(body.engineerBId)
  if (!nameA || !nameB) {
    return sendError(res, 400, "engineerAId and engineerBId must be engineers")
  }

  const created = await prisma.$transaction(async (tx) => {
    const createdA = await tx.override.create({
      data: {
        rotationId,
        startDate: new Date(overrideForA.startDate),
        endDate: new Date(overrideForA.endDate),
        replacementEngineerId: overrideForA.replacementEngineerId,
        replacementEngineerName: nameB,
        originalEngineerId: overrideForA.originalEngineerId ?? null,
        originalEngineerName: nameA,
        reason: body.reason ?? null,
        swapGroupId,
        createdByEmail: user.email as string,
      },
    })

    const createdB = await tx.override.create({
      data: {
        rotationId,
        startDate: new Date(overrideForB.startDate),
        endDate: new Date(overrideForB.endDate),
        replacementEngineerId: overrideForB.replacementEngineerId,
        replacementEngineerName: nameA,
        originalEngineerId: overrideForB.originalEngineerId ?? null,
        originalEngineerName: nameB,
        reason: body.reason ?? null,
        swapGroupId,
        createdByEmail: user.email as string,
      },
    })

    await recordEvent(tx, {
      action: "swap.created",
      actorEmail: user.email as string,
      summary: `Swapped shifts between ${nameA} and ${nameB} on "${rotation.name}"`,
      rotationId: rotation.id,
      rotationName: rotation.name,
    })

    return [createdA, createdB]
  })

  return res.status(201).json(created.map(serializeOverride))
}
