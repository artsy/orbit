import { createMocks } from "node-mocks-http"
import type { NextApiRequest, NextApiResponse } from "next"

jest.mock("lib/db", () => ({
  prisma: {
    override: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    engineer: {
      findMany: jest.fn(),
    },
    event: {
      create: jest.fn(),
    },
  },
}))

jest.mock("utils/auth", () => ({
  getSessionUser: jest.fn(),
}))

import { prisma } from "lib/db"
import { getSessionUser } from "utils/auth"
import handler from "../[id].page"

const mockGetSessionUser = getSessionUser as jest.Mock
const mockFindUnique = prisma.override.findUnique as jest.Mock
const mockUpdate = prisma.override.update as jest.Mock
const mockEngineerFindMany = prisma.engineer.findMany as jest.Mock

const TEAM_USER = {
  name: "Ada Lovelace",
  email: "ada@artsy.net",
  accessToken: "token",
  roles: ["team"],
}

const OVERRIDE = {
  id: "override-1",
  rotationId: "rotation-1",
  startDate: new Date("2026-01-05T00:00:00.000Z"),
  endDate: new Date("2026-01-11T00:00:00.000Z"),
  replacementEngineerId: "eng-a",
  replacementEngineerName: "Engineer A",
  originalEngineerId: null,
  originalEngineerName: null,
  reason: null,
  createdByEmail: "ada@artsy.net",
  swapGroupId: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  rotation: { id: "rotation-1", name: "Weekly On-Call" },
}

const patch = async (body: Record<string, unknown>) => {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "PATCH",
    query: { id: "override-1" },
    body,
  })
  await handler(req, res)
  return res
}

beforeEach(() => {
  jest.clearAllMocks()
  mockGetSessionUser.mockResolvedValue(TEAM_USER)
  mockFindUnique.mockResolvedValue(OVERRIDE)
  mockUpdate.mockImplementation(({ data }) =>
    Promise.resolve({ ...OVERRIDE, ...data })
  )
})

describe("PATCH /api/overrides/[id]", () => {
  it("stores the new replacement's name with the id", async () => {
    mockEngineerFindMany.mockResolvedValue([
      { id: "eng-b", name: "Engineer B" },
    ])

    const res = await patch({ replacementEngineerId: "eng-b" })

    expect(res._getStatusCode()).toBe(200)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "override-1" },
      data: {
        replacementEngineerId: "eng-b",
        replacementEngineerName: "Engineer B",
      },
    })
  })

  it("returns 400 when the new replacement is not an engineer", async () => {
    mockEngineerFindMany.mockResolvedValue([])

    const res = await patch({ replacementEngineerId: "nobody" })

    expect(res._getStatusCode()).toBe(400)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it("leaves the stored name alone when the replacement is unchanged", async () => {
    await patch({ reason: "conference" })

    expect(mockEngineerFindMany).not.toHaveBeenCalled()
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "override-1" },
      data: { reason: "conference" },
    })
  })
})
