import type { Prisma, Rotation } from "@prisma/client"

import {
  recordMembershipVersion,
  recordMembershipVersionsForEngineer,
} from "utils/api/membership"

const mockMemberFindMany = jest.fn()
const mockVersionFindMany = jest.fn()
const mockVersionUpsert = jest.fn()
const mockVersionDeleteMany = jest.fn()

const client = {
  rotationMember: { findMany: mockMemberFindMany },
  rotationMembership: {
    findMany: mockVersionFindMany,
    upsert: mockVersionUpsert,
    deleteMany: mockVersionDeleteMany,
  },
} as unknown as Prisma.TransactionClient

const ANCHOR = new Date("2026-01-05T00:00:00.000Z")

const ROTATION: Rotation = {
  id: "rotation-1",
  name: "Weekly On-Call",
  description: null,
  cadenceDays: 7,
  anchorDate: ANCHOR,
  timezone: "UTC",
  kind: "scheduled",
  nextPosition: 0,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}

const member = (engineerId: string, position: number) => ({
  id: `member-${engineerId}`,
  rotationId: "rotation-1",
  engineerId,
  position,
  engineer: { id: engineerId, name: `Engineer ${engineerId}` },
})

const version = (engineerIds: string[]) => ({
  id: "version-1",
  rotationId: "rotation-1",
  effectiveFrom: ANCHOR,
  indexOffset: 0,
  entries: engineerIds.map((engineerId) => ({
    engineerId,
    name: `Engineer ${engineerId}`,
  })),
  createdAt: ANCHOR,
})

// Period 1 of the rotation: the next period starts on 2026-01-19.
const NOW = new Date("2026-01-14T12:00:00.000Z")

beforeEach(() => {
  jest.clearAllMocks()
  mockVersionFindMany.mockResolvedValue([])
})

describe("recordMembershipVersion", () => {
  it("does nothing for a turn rotation", async () => {
    await recordMembershipVersion(client, { ...ROTATION, kind: "turn" }, NOW)

    expect(mockMemberFindMany).not.toHaveBeenCalled()
    expect(mockVersionUpsert).not.toHaveBeenCalled()
  })

  it("lists only active members, in position order", async () => {
    mockMemberFindMany.mockResolvedValue([member("eng-a", 0)])

    await recordMembershipVersion(client, ROTATION, NOW)

    expect(mockMemberFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { rotationId: "rotation-1", engineer: { active: true } },
        orderBy: { position: "asc" },
      })
    )
  })

  it("applies the first list from the anchor date", async () => {
    mockMemberFindMany.mockResolvedValue([
      member("eng-a", 0),
      member("eng-b", 1),
    ])

    await recordMembershipVersion(client, ROTATION, NOW)

    expect(mockVersionUpsert).toHaveBeenCalledWith({
      where: {
        rotationId_effectiveFrom: {
          rotationId: "rotation-1",
          effectiveFrom: ANCHOR,
        },
      },
      create: {
        rotationId: "rotation-1",
        effectiveFrom: ANCHOR,
        indexOffset: 0,
        entries: [
          { engineerId: "eng-a", name: "Engineer eng-a" },
          { engineerId: "eng-b", name: "Engineer eng-b" },
        ],
      },
      update: expect.objectContaining({ indexOffset: 0 }),
    })
  })

  it("applies a later change from the end of the current period", async () => {
    mockVersionFindMany.mockResolvedValue([
      version(["eng-a", "eng-b", "eng-c"]),
    ])
    mockMemberFindMany.mockResolvedValue([
      member("eng-d", 0),
      member("eng-a", 1),
      member("eng-b", 2),
      member("eng-c", 3),
    ])

    await recordMembershipVersion(client, ROTATION, NOW)

    const effectiveFrom = new Date("2026-01-19T00:00:00.000Z")
    expect(mockVersionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          rotationId_effectiveFrom: { rotationId: "rotation-1", effectiveFrom },
        },
        // eng-c is next up in period 2 and sits at index 3, so (2 + 1) % 4.
        create: expect.objectContaining({ effectiveFrom, indexOffset: 1 }),
      })
    )
  })

  it("drops a version queued after the new one, so it can't undo the change", async () => {
    // The anchor version is queued in the future; this edit starts sooner.
    mockVersionFindMany.mockResolvedValue([version(["eng-a", "eng-b"])])
    mockMemberFindMany.mockResolvedValue([
      member("eng-c", 0),
      member("eng-d", 1),
    ])

    await recordMembershipVersion(
      client,
      ROTATION,
      new Date("2025-12-10T12:00:00.000Z")
    )

    const effectiveFrom = new Date("2025-12-15T00:00:00.000Z")
    expect(mockVersionDeleteMany).toHaveBeenCalledWith({
      where: { rotationId: "rotation-1", effectiveFrom: { gt: effectiveFrom } },
    })
    expect(mockVersionUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ effectiveFrom }),
      })
    )
  })
})

describe("recordMembershipVersionsForEngineer", () => {
  it("records a version in each scheduled rotation the engineer is in", async () => {
    const other = { ...ROTATION, id: "rotation-2" }
    mockMemberFindMany
      .mockResolvedValueOnce([{ rotation: ROTATION }, { rotation: other }])
      .mockResolvedValue([member("eng-a", 0)])

    await recordMembershipVersionsForEngineer(client, "eng-a", NOW)

    expect(mockMemberFindMany).toHaveBeenNthCalledWith(1, {
      where: { engineerId: "eng-a", rotation: { kind: "scheduled" } },
      include: { rotation: true },
    })
    expect(
      mockVersionUpsert.mock.calls.map(
        ([arg]) => arg.where.rotationId_effectiveFrom.rotationId
      )
    ).toEqual(["rotation-1", "rotation-2"])
  })
})
