/**
 * Converts Prisma rows (which use `Date` objects) into the contract shape
 * from `rotations/types` (which uses ISO 8601 strings), so they can be fed
 * straight into the pure logic module in `rotations/logic`.
 *
 * When sending JSON responses directly to the client, `res.json()` already
 * serializes `Date` -> ISO string, so these helpers are only needed where we
 * hand data to the logic module (or want a consistent shape either way).
 */
import type {
  Engineer as PrismaEngineer,
  Event as PrismaEvent,
  Override as PrismaOverride,
  Rotation as PrismaRotation,
  RotationMembership as PrismaRotationMembership,
  RotationMember as PrismaRotationMember,
  Team as PrismaTeam,
  TeamMember as PrismaTeamMember,
} from "@prisma/client"

import {
  Engineer,
  EventLogEntry,
  MembershipEntry,
  Override,
  Rotation,
  RotationKind,
  RotationMember,
  RotationMembershipVersion,
  Team,
  TeamMember,
} from "rotations/types"

export function serializeEngineer(engineer: PrismaEngineer): Engineer {
  return {
    id: engineer.id,
    name: engineer.name,
    email: engineer.email,
    slackUserId: engineer.slackUserId,
    active: engineer.active,
    createdAt: engineer.createdAt.toISOString(),
  }
}

export function serializeRotation(rotation: PrismaRotation): Rotation {
  return {
    id: rotation.id,
    name: rotation.name,
    cadenceDays: rotation.cadenceDays,
    anchorDate: rotation.anchorDate.toISOString(),
    timezone: rotation.timezone,
    description: rotation.description,
    kind: rotation.kind as RotationKind,
    nextPosition: rotation.nextPosition,
    createdAt: rotation.createdAt.toISOString(),
  }
}

export function serializeMember(
  member: PrismaRotationMember & { engineer?: PrismaEngineer }
): RotationMember {
  return {
    id: member.id,
    rotationId: member.rotationId,
    engineerId: member.engineerId,
    position: member.position,
    engineer: member.engineer ? serializeEngineer(member.engineer) : undefined,
  }
}

function isMembershipEntry(value: unknown): value is MembershipEntry {
  if (typeof value !== "object" || value === null) return false
  return (
    "engineerId" in value &&
    typeof value.engineerId === "string" &&
    "name" in value &&
    typeof value.name === "string"
  )
}

export function serializeMembership(
  version: PrismaRotationMembership
): RotationMembershipVersion {
  return {
    id: version.id,
    rotationId: version.rotationId,
    effectiveFrom: version.effectiveFrom.toISOString(),
    indexOffset: version.indexOffset,
    entries: Array.isArray(version.entries)
      ? version.entries.flatMap((entry) =>
          isMembershipEntry(entry)
            ? [{ engineerId: entry.engineerId, name: entry.name }]
            : []
        )
      : [],
    createdAt: version.createdAt.toISOString(),
  }
}

export function serializeOverride(
  override: PrismaOverride & { replacementEngineer?: PrismaEngineer }
): Override {
  return {
    id: override.id,
    rotationId: override.rotationId,
    startDate: override.startDate.toISOString(),
    endDate: override.endDate.toISOString(),
    replacementEngineerId: override.replacementEngineerId,
    originalEngineerId: override.originalEngineerId,
    reason: override.reason,
    createdByEmail: override.createdByEmail,
    swapGroupId: override.swapGroupId,
    createdAt: override.createdAt.toISOString(),
    replacementEngineer: override.replacementEngineer
      ? serializeEngineer(override.replacementEngineer)
      : undefined,
  }
}

export function serializeTeam(team: PrismaTeam): Team {
  return {
    id: team.id,
    name: team.name,
    createdAt: team.createdAt.toISOString(),
  }
}

export function serializeTeamMember(
  member: PrismaTeamMember & { engineer?: PrismaEngineer }
): TeamMember {
  return {
    id: member.id,
    teamId: member.teamId,
    engineerId: member.engineerId,
    engineer: member.engineer ? serializeEngineer(member.engineer) : undefined,
  }
}

export function serializeEvent(event: PrismaEvent): EventLogEntry {
  return {
    id: event.id,
    action: event.action,
    summary: event.summary,
    actorEmail: event.actorEmail,
    rotationId: event.rotationId,
    rotationName: event.rotationName,
    createdAt: event.createdAt.toISOString(),
  }
}
