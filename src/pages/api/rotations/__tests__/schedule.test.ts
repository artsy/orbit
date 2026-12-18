import { createMocks } from "node-mocks-http"
import type { NextApiRequest, NextApiResponse } from "next"

jest.mock("lib/db", () => ({
  prisma: {
    rotation: {
      findUnique: jest.fn(),
    },
    rotationMembership: {
      findMany: jest.fn(),
    },
    override: {
      findMany: jest.fn(),
    },
  },
}))

jest.mock("utils/auth", () => ({
  getSessionUser: jest.fn(),
}))

import { prisma } from "lib/db"
import { getSessionUser } from "utils/auth"
import handler from "../[id]/schedule.page"

const mockGetSessionUser = getSessionUser as jest.Mock
const mockRotationFindUnique = prisma.rotation.findUnique as jest.Mock
const mockVersionFindMany = prisma.rotationMembership.findMany as jest.Mock
const mockOverrideFindMany = prisma.override.findMany as jest.Mock

const TEAM_USER = {
  name: "Ada Lovelace",
  email: "ada@artsy.net",
  accessToken: "token",
  roles: ["team"],
}

const ROTATION = {
  id: "rotation-1",
  name: "Weekly On-Call",
  cadenceDays: 7,
  anchorDate: new Date("2026-01-05T00:00:00.000Z"),
  timezone: "UTC",
  description: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}

const VERSION = {
  id: "version-1",
  rotationId: "rotation-1",
  effectiveFrom: new Date("2026-01-05T00:00:00.000Z"),
  indexOffset: 0,
  entries: [{ engineerId: "eng-a", name: "Engineer A" }],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}

function buildReq(query: Record<string, string>) {
  return createMocks<NextApiRequest, NextApiResponse>({
    method: "GET",
    query: { id: "rotation-1", ...query },
  })
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe("/api/rotations/[id]/schedule", () => {
  it("returns 401 when there is no session user", async () => {
    mockGetSessionUser.mockResolvedValue(undefined)

    const { req, res } = buildReq({
      start: "2026-01-05T00:00:00.000Z",
      end: "2026-01-12T00:00:00.000Z",
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(401)
  })

  it("returns 400 when start/end are missing", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)

    const { req, res } = buildReq({})

    await handler(req, res)

    expect(res._getStatusCode()).toBe(400)
  })

  it("returns 404 when the rotation does not exist", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockRotationFindUnique.mockResolvedValue(null)

    const { req, res } = buildReq({
      start: "2026-01-05T00:00:00.000Z",
      end: "2026-01-12T00:00:00.000Z",
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(404)
  })

  it("returns 405 for unsupported methods", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      query: { id: "rotation-1" },
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(405)
  })

  it("returns schedule entries on the happy path", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockRotationFindUnique.mockResolvedValue(ROTATION)
    mockVersionFindMany.mockResolvedValue([VERSION])
    mockOverrideFindMany.mockResolvedValue([])

    const { req, res } = buildReq({
      start: "2026-01-05T00:00:00.000Z",
      end: "2026-01-12T00:00:00.000Z",
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(200)
    const data = res._getJSONData() as any
    expect(data.rotation.id).toBe("rotation-1")
    expect(data.versions).toHaveLength(1)
    expect(data.entries.length).toBeGreaterThan(0)
    expect(data.entries[0].baseEngineerId).toBe("eng-a")
    expect(data.entries[0].effectiveEngineerId).toBe("eng-a")
  })

  it("returns 400 for a turn rotation", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockRotationFindUnique.mockResolvedValue({ ...ROTATION, kind: "turn" })

    const { req, res } = buildReq({
      start: "2026-01-05T00:00:00.000Z",
      end: "2026-01-12T00:00:00.000Z",
    })
    await handler(req, res)

    expect(res._getStatusCode()).toBe(400)
    expect((res._getJSONData() as any).error).toBe(
      "turn-based rotation has no schedule"
    )
    expect(mockVersionFindMany).not.toHaveBeenCalled()
  })
})
