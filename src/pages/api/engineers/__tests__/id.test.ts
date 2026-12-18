import { createMocks } from "node-mocks-http"
import type { NextApiRequest, NextApiResponse } from "next"

jest.mock("lib/db", () => ({
  prisma: {
    engineer: {
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    override: {
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    rotationMember: {
      deleteMany: jest.fn(),
    },
    teamMember: {
      deleteMany: jest.fn(),
    },
    event: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}))

jest.mock("utils/auth", () => ({
  getSessionUser: jest.fn(),
}))

jest.mock("utils/api/membership", () => ({
  recordMembershipVersion: jest.fn(),
  recordMembershipVersionsForEngineer: jest.fn(),
  rotationsListing: jest.fn(),
  scheduledRotationsOf: jest.fn(),
}))

import { prisma } from "lib/db"
import { getSessionUser } from "utils/auth"
import {
  recordMembershipVersion,
  recordMembershipVersionsForEngineer,
  rotationsListing,
  scheduledRotationsOf,
} from "utils/api/membership"
import handler from "../[id].page"

const mockGetSessionUser = getSessionUser as jest.Mock
const mockFindUnique = prisma.engineer.findUnique as jest.Mock
const mockUpdate = prisma.engineer.update as jest.Mock
const mockRecordEvent = prisma.event.create as jest.Mock
const mockTransaction = prisma.$transaction as jest.Mock
const mockRecordVersions = recordMembershipVersionsForEngineer as jest.Mock
const mockRecordVersion = recordMembershipVersion as jest.Mock
const mockRotationsListing = rotationsListing as jest.Mock
const mockScheduledRotationsOf = scheduledRotationsOf as jest.Mock
const mockEngineerDelete = prisma.engineer.delete as jest.Mock
const mockMemberDeleteMany = prisma.rotationMember.deleteMany as jest.Mock

const TEAM_USER = {
  name: "Ada Lovelace",
  email: "ada@artsy.net",
  accessToken: "token",
  roles: ["team"],
}

const ENGINEER = {
  id: "eng-1",
  name: "Ada Lovelace",
  email: "ada@artsy.net",
  slackUserId: null,
  active: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}

beforeEach(() => {
  jest.clearAllMocks()
  mockTransaction.mockImplementation((callback) => callback(prisma))
})

describe("/api/engineers/[id]", () => {
  it("returns 401 when there is no session user", async () => {
    mockGetSessionUser.mockResolvedValue(undefined)

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "eng-1" },
      body: { name: "New Name" },
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(401)
  })

  it("returns 403 when the user lacks the team role", async () => {
    mockGetSessionUser.mockResolvedValue({ ...TEAM_USER, roles: [] })

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "eng-1" },
      body: { name: "New Name" },
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(403)
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it("returns 404 when the engineer doesn't exist", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockFindUnique.mockResolvedValue(null)

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "nope" },
      body: { name: "New Name" },
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(404)
  })

  it("applies a partial update on PATCH and records an event", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockFindUnique.mockResolvedValue(ENGINEER)
    mockUpdate.mockResolvedValue({
      ...ENGINEER,
      name: "Ada K. Lovelace",
      slackUserId: "U123",
      active: false,
    })

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "eng-1" },
      body: { name: "Ada K. Lovelace", slackUserId: "U123", active: false },
    })

    await handler(req, res)

    expect(res._getStatusCode()).toBe(200)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "eng-1" },
      data: { name: "Ada K. Lovelace", slackUserId: "U123", active: false },
    })

    const data = res._getJSONData() as any
    expect(data.name).toBe("Ada K. Lovelace")
    expect(data.active).toBe(false)

    expect(mockRecordEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "engineer.updated",
        actorEmail: "ada@artsy.net",
      }),
    })
  })

  it("records membership versions when an engineer is deactivated", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockFindUnique.mockResolvedValue(ENGINEER)
    mockUpdate.mockResolvedValue({ ...ENGINEER, active: false })

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "eng-1" },
      body: { active: false },
    })
    await handler(req, res)

    expect(mockRecordVersions).toHaveBeenCalledWith(
      prisma,
      "eng-1",
      expect.any(Date)
    )
  })

  it("leaves membership versions alone when active does not change", async () => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockFindUnique.mockResolvedValue(ENGINEER)
    mockUpdate.mockResolvedValue({ ...ENGINEER, name: "New Name" })

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PATCH",
      query: { id: "eng-1" },
      body: { name: "New Name", active: true },
    })
    await handler(req, res)

    expect(res._getStatusCode()).toBe(200)
    expect(mockRecordVersions).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/engineers/[id]", () => {
  const ROTATION = { id: "rotation-1", name: "Weekly On-Call" }

  const callDelete = async (query: Record<string, string> = {}) => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "DELETE",
      query: { id: "eng-1", ...query },
    })
    await handler(req, res)
    return res
  }

  beforeEach(() => {
    mockGetSessionUser.mockResolvedValue(TEAM_USER)
    mockFindUnique.mockResolvedValue(ENGINEER)
    mockEngineerDelete.mockResolvedValue(ENGINEER)
    mockRotationsListing.mockResolvedValue([])
    mockScheduledRotationsOf.mockResolvedValue([])
  })

  it("returns 409 with the rotations when the engineer is in their history", async () => {
    mockRotationsListing.mockResolvedValue([ROTATION])

    const res = await callDelete()

    expect(res._getStatusCode()).toBe(409)
    expect(res._getJSONData()).toEqual({
      error: expect.stringContaining("Weekly On-Call"),
      rotations: [ROTATION],
    })
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("deletes anyway with force=true", async () => {
    mockRotationsListing.mockResolvedValue([ROTATION])

    const res = await callDelete({ force: "true" })

    expect(res._getStatusCode()).toBe(200)
    expect(mockEngineerDelete).toHaveBeenCalledWith({ where: { id: "eng-1" } })
  })

  it("deletes without a warning when no history lists the engineer", async () => {
    const res = await callDelete()

    expect(res._getStatusCode()).toBe(200)
    expect(mockEngineerDelete).toHaveBeenCalled()
  })

  it("leaves the engineer's overrides and swaps in place", async () => {
    await callDelete({ force: "true" })

    expect(prisma.override.deleteMany).not.toHaveBeenCalled()
    expect(prisma.override.updateMany).not.toHaveBeenCalled()
  })

  it("records a version for each scheduled rotation after removing the member rows", async () => {
    mockScheduledRotationsOf.mockResolvedValue([ROTATION])

    await callDelete({ force: "true" })

    expect(mockRecordVersion).toHaveBeenCalledWith(
      prisma,
      ROTATION,
      expect.any(Date)
    )
    expect(mockMemberDeleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockRecordVersion.mock.invocationCallOrder[0]
    )
  })
})
