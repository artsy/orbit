import { createMocks } from "node-mocks-http"
import type { NextApiRequest, NextApiResponse } from "next"

jest.mock("lib/db", () => ({
  prisma: {
    engineer: {
      findFirst: jest.fn(),
    },
    rotation: {
      findMany: jest.fn(),
    },
  },
}))

jest.mock("utils/auth", () => ({
  getSessionUser: jest.fn(),
}))

import { prisma } from "lib/db"
import { MyScheduleResponse } from "rotations/types"
import { getSessionUser } from "utils/auth"
import handler from "../schedule.page"

const mockGetSessionUser = getSessionUser as jest.Mock
const mockEngineerFindFirst = prisma.engineer.findFirst as jest.Mock
const mockRotationFindMany = prisma.rotation.findMany as jest.Mock

const TEAM_USER = {
  name: "Ada Example",
  email: "Ada@Example.com",
  accessToken: "token",
  roles: ["team"],
}

const CREATED_AT = new Date("2026-01-01T00:00:00.000Z")

const engineer = (id: string, overrides = {}) => ({
  id,
  name: `Engineer ${id}`,
  email: `${id}@example.com`,
  slackUserId: null,
  active: true,
  createdAt: CREATED_AT,
  ...overrides,
})

const ADA = engineer("eng-ada", { email: "ada@example.com" })
const BEN = engineer("eng-ben")

const member = (rotationId: string, who: typeof ADA, position: number) => ({
  id: `${rotationId}-${who.id}`,
  rotationId,
  engineerId: who.id,
  position,
  engineer: who,
})

// Weekly rotation anchored on Mon 2026-01-05 UTC: Jan 5 to Jan 12 is period 0.
const rotation = (
  id: string,
  name: string,
  members: unknown[],
  overrides: unknown[] = []
) => ({
  id,
  name,
  cadenceDays: 7,
  anchorDate: new Date("2026-01-05T00:00:00.000Z"),
  timezone: "UTC",
  description: null,
  kind: "scheduled",
  nextPosition: 0,
  createdAt: CREATED_AT,
  members,
  overrides,
})

const override = (replacement: typeof ADA, start: string, end: string) => ({
  id: "override-1",
  rotationId: "rot-1",
  startDate: new Date(start),
  endDate: new Date(end),
  replacementEngineerId: replacement.id,
  originalEngineerId: null,
  reason: null,
  createdByEmail: "user@example.com",
  swapGroupId: null,
  createdAt: CREATED_AT,
  replacementEngineer: replacement,
})

// Covers periods 0 and 1 of the rotations above.
const QUERY = {
  start: "2026-01-05T00:00:00.000Z",
  end: "2026-01-18T00:00:00.000Z",
}

function buildReq(query: Record<string, string> = QUERY, method = "GET") {
  return createMocks<NextApiRequest, NextApiResponse>({
    method: method as "GET",
    query,
  })
}

const bodyOf = (res: ReturnType<typeof buildReq>["res"]) =>
  res._getJSONData() as MyScheduleResponse

beforeEach(() => {
  jest.resetAllMocks()
  mockGetSessionUser.mockResolvedValue(TEAM_USER)
  mockEngineerFindFirst.mockResolvedValue(ADA)
  mockRotationFindMany.mockResolvedValue([])
})

describe("GET /api/me/schedule", () => {
  it("returns 401 when there is no session user", async () => {
    mockGetSessionUser.mockResolvedValue(undefined)
    const { req, res } = buildReq()

    await handler(req, res)

    expect(res._getStatusCode()).toBe(401)
  })

  it("returns 403 without a role that can read rotations", async () => {
    mockGetSessionUser.mockResolvedValue({ ...TEAM_USER, roles: ["guest"] })
    const { req, res } = buildReq()

    await handler(req, res)

    expect(res._getStatusCode()).toBe(403)
  })

  it("returns 405 for unsupported methods", async () => {
    const { req, res } = buildReq(QUERY, "POST")

    await handler(req, res)

    expect(res._getStatusCode()).toBe(405)
  })

  it("returns 400 when start and end are missing or invalid", async () => {
    const missing = buildReq({})
    await handler(missing.req, missing.res)
    expect(missing.res._getStatusCode()).toBe(400)

    const invalid = buildReq({ start: "nope", end: QUERY.end })
    await handler(invalid.req, invalid.res)
    expect(invalid.res._getStatusCode()).toBe(400)
  })

  it("looks the engineer up by email, ignoring case", async () => {
    const { req, res } = buildReq()

    await handler(req, res)

    expect(mockEngineerFindFirst).toHaveBeenCalledWith({
      where: { email: { equals: "Ada@Example.com", mode: "insensitive" } },
    })
  })

  it("returns a null engineer and no shifts when no engineer matches", async () => {
    mockEngineerFindFirst.mockResolvedValue(null)
    const { req, res } = buildReq()

    await handler(req, res)

    expect(res._getStatusCode()).toBe(200)
    expect(bodyOf(res)).toEqual({ engineer: null, shifts: [] })
    expect(mockRotationFindMany).not.toHaveBeenCalled()
  })

  it("returns the engineer and no shifts when the engineer is inactive", async () => {
    mockEngineerFindFirst.mockResolvedValue({ ...ADA, active: false })
    const { req, res } = buildReq()

    await handler(req, res)

    const data = bodyOf(res)
    expect(data.engineer).toMatchObject({ id: "eng-ada", active: false })
    expect(data.shifts).toEqual([])
    expect(mockRotationFindMany).not.toHaveBeenCalled()
  })

  it("only asks for scheduled rotations", async () => {
    const { req, res } = buildReq()

    await handler(req, res)

    expect(mockRotationFindMany.mock.calls[0][0].where.kind).toBe("scheduled")
  })

  it("returns only the periods the engineer is on call for", async () => {
    mockRotationFindMany.mockResolvedValue([
      rotation("rot-1", "Platform", [
        member("rot-1", ADA, 0),
        member("rot-1", BEN, 1),
      ]),
    ])
    const { req, res } = buildReq()

    await handler(req, res)

    expect(bodyOf(res).shifts).toEqual([
      {
        rotationId: "rot-1",
        rotationName: "Platform",
        timezone: "UTC",
        periodStart: "2026-01-05T00:00:00.000Z",
        periodEnd: "2026-01-12T00:00:00.000Z",
      },
    ])
  })

  it("includes a period the engineer covers through an override", async () => {
    // Ada is not a member. She covers Ben's period starting Jan 12.
    mockRotationFindMany.mockResolvedValue([
      rotation(
        "rot-1",
        "Platform",
        [member("rot-1", BEN, 0)],
        [override(ADA, "2026-01-12T00:00:00.000Z", "2026-01-18T00:00:00.000Z")]
      ),
    ])
    const { req, res } = buildReq()

    await handler(req, res)

    const { shifts } = bodyOf(res)
    expect(shifts).toHaveLength(1)
    expect(shifts[0].periodStart).toBe("2026-01-12T00:00:00.000Z")

    // The rotation is only found because the query also matches overrides
    // where Ada is the replacement, not just rotations she belongs to.
    expect(mockRotationFindMany.mock.calls[0][0].where.OR).toContainEqual({
      overrides: {
        some: expect.objectContaining({ replacementEngineerId: "eng-ada" }),
      },
    })
  })

  it("drops a period an override hands to someone else", async () => {
    mockRotationFindMany.mockResolvedValue([
      rotation(
        "rot-1",
        "Platform",
        [member("rot-1", ADA, 0), member("rot-1", BEN, 1)],
        [override(BEN, "2026-01-05T00:00:00.000Z", "2026-01-11T00:00:00.000Z")]
      ),
    ])
    const { req, res } = buildReq()

    await handler(req, res)

    expect(bodyOf(res).shifts).toEqual([])
  })

  it("merges shifts from several rotations, soonest first", async () => {
    // In rot-2 Ada is second, so her period starts a week after rot-1's.
    mockRotationFindMany.mockResolvedValue([
      rotation("rot-2", "Support", [
        member("rot-2", BEN, 0),
        member("rot-2", ADA, 1),
      ]),
      rotation("rot-1", "Platform", [
        member("rot-1", ADA, 0),
        member("rot-1", BEN, 1),
      ]),
    ])
    const { req, res } = buildReq()

    await handler(req, res)

    const { shifts } = bodyOf(res)
    expect(shifts.map((s: { rotationId: string }) => s.rotationId)).toEqual([
      "rot-1",
      "rot-2",
    ])
  })
})
