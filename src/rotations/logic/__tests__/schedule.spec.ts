import { addDays, parseISO } from "date-fns"

import { Override, Rotation, RotationMembershipVersion } from "rotations/types"

import {
  applyOverrides,
  buildSwap,
  computeBaseAssignment,
  effectiveAssignmentForDate,
  getPeriodBounds,
  getScheduleForRange,
  isSwapGroupCurrent,
  nextVersion,
  versionInForce,
} from "../schedule"
import { upcomingShiftsFor } from "../shifts"

// ---------------------------------------------------------------------------
// Fixture factories
// ---------------------------------------------------------------------------

const ANCHOR = "2026-01-05T00:00:00.000Z"
const ANCHOR_DATE = new Date(ANCHOR)

function makeRotation(overrides: Partial<Rotation> = {}): Rotation {
  return {
    id: "rotation-1",
    name: "Weekly On-Call",
    cadenceDays: 7,
    anchorDate: ANCHOR,
    timezone: "UTC",
    description: null,
    kind: "scheduled",
    nextPosition: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

function makeVersion(
  engineerIds: string[],
  overrides: Partial<RotationMembershipVersion> = {}
): RotationMembershipVersion {
  return {
    id: `version-${overrides.effectiveFrom ?? ANCHOR}`,
    rotationId: "rotation-1",
    effectiveFrom: ANCHOR,
    indexOffset: 0,
    entries: engineerIds.map((engineerId) => ({
      engineerId,
      name: engineerId,
    })),
    createdAt: ANCHOR,
    ...overrides,
  }
}

function makeOverride(overrides: Partial<Override> = {}): Override {
  return {
    id: "override-1",
    rotationId: "rotation-1",
    startDate: ANCHOR,
    endDate: ANCHOR,
    replacementEngineerId: "eng-replacement",
    replacementEngineerName: "Replacement",
    originalEngineerId: null,
    originalEngineerName: null,
    reason: null,
    createdByEmail: "someone@example.com",
    swapGroupId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

const THREE_VERSIONS = [makeVersion(["eng-a", "eng-b", "eng-c"])]

// ---------------------------------------------------------------------------
// computeBaseAssignment
// ---------------------------------------------------------------------------

describe("computeBaseAssignment", () => {
  const rotation = makeRotation()

  it("assigns the first member at the anchor date", () => {
    expect(computeBaseAssignment(rotation, THREE_VERSIONS, ANCHOR_DATE)).toBe(
      "eng-a"
    )
  })

  it("cycles round-robin across subsequent periods", () => {
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 7))
    ).toBe("eng-b")
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 14))
    ).toBe("eng-c")
  })

  it("wraps back around to the first member after a full cycle", () => {
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 21))
    ).toBe("eng-a")
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 28))
    ).toBe("eng-b")
  })

  it("stays within a period (does not roll over mid-period)", () => {
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 6))
    ).toBe("eng-a")
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 13))
    ).toBe("eng-b")
  })

  it("handles dates before the anchor with a non-negative wrap", () => {
    // period -1 spans days [-7, -1] -> wrapped index 2 -> eng-c
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, -1))
    ).toBe("eng-c")
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, -7))
    ).toBe("eng-c")
    // period -2 spans days [-14, -8] -> wrapped index 1 -> eng-b
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, -8))
    ).toBe("eng-b")
    // period -3 spans days [-21, -15] -> wrapped index 0 -> eng-a
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, -21))
    ).toBe("eng-a")
  })

  it("always returns the sole engineer for a single-member rotation", () => {
    const soloVersions = [makeVersion(["eng-solo"])]
    expect(computeBaseAssignment(rotation, soloVersions, ANCHOR_DATE)).toBe(
      "eng-solo"
    )
    expect(
      computeBaseAssignment(rotation, soloVersions, addDays(ANCHOR_DATE, 100))
    ).toBe("eng-solo")
    expect(
      computeBaseAssignment(rotation, soloVersions, addDays(ANCHOR_DATE, -100))
    ).toBe("eng-solo")
  })

  it("returns null when the rotation has no members", () => {
    expect(computeBaseAssignment(rotation, [], ANCHOR_DATE)).toBeNull()
  })

  it("clamps pathological cadence (< 1) to a single day", () => {
    const brokenRotation = makeRotation({ cadenceDays: 0 })
    expect(
      computeBaseAssignment(
        brokenRotation,
        THREE_VERSIONS,
        addDays(ANCHOR_DATE, 1)
      )
    ).toBe("eng-b")
  })
})

// ---------------------------------------------------------------------------
// getPeriodBounds
// ---------------------------------------------------------------------------

describe("getPeriodBounds", () => {
  const rotation = makeRotation()

  it("returns period 0 bounds for the anchor date", () => {
    const bounds = getPeriodBounds(rotation, ANCHOR_DATE)
    expect(bounds.periodIndex).toBe(0)
    expect(bounds.periodStart).toEqual(ANCHOR_DATE)
    expect(bounds.periodEnd).toEqual(addDays(ANCHOR_DATE, 7))
  })

  it("returns the correct bounds for a date mid-period", () => {
    const bounds = getPeriodBounds(rotation, addDays(ANCHOR_DATE, 10))
    expect(bounds.periodIndex).toBe(1)
    expect(bounds.periodStart).toEqual(addDays(ANCHOR_DATE, 7))
    expect(bounds.periodEnd).toEqual(addDays(ANCHOR_DATE, 14))
  })

  it("returns negative-index bounds for dates before the anchor", () => {
    const bounds = getPeriodBounds(rotation, addDays(ANCHOR_DATE, -3))
    expect(bounds.periodIndex).toBe(-1)
    expect(bounds.periodStart).toEqual(addDays(ANCHOR_DATE, -7))
    expect(bounds.periodEnd).toEqual(ANCHOR_DATE)
  })
})

// ---------------------------------------------------------------------------
// applyOverrides
// ---------------------------------------------------------------------------

describe("applyOverrides", () => {
  it("returns the base assignment untouched when no overrides apply", () => {
    const result = applyOverrides("eng-a", [], ANCHOR_DATE)
    expect(result).toEqual({ effectiveEngineerId: "eng-a", override: null })
  })

  it("applies an override that fully covers the period", () => {
    const override = makeOverride({
      startDate: ANCHOR,
      endDate: addDays(ANCHOR_DATE, 6).toISOString(),
      replacementEngineerId: "eng-cover",
    })
    const result = applyOverrides("eng-a", [override], addDays(ANCHOR_DATE, 3))
    expect(result.effectiveEngineerId).toBe("eng-cover")
    expect(result.override).toEqual(override)
  })

  it("respects inclusive start/end boundaries", () => {
    const override = makeOverride({
      startDate: addDays(ANCHOR_DATE, 1).toISOString(),
      endDate: addDays(ANCHOR_DATE, 3).toISOString(),
      replacementEngineerId: "eng-cover",
    })
    expect(
      applyOverrides("eng-a", [override], addDays(ANCHOR_DATE, 1))
        .effectiveEngineerId
    ).toBe("eng-cover")
    expect(
      applyOverrides("eng-a", [override], addDays(ANCHOR_DATE, 3))
        .effectiveEngineerId
    ).toBe("eng-cover")
  })

  it("does not apply an override outside its date range (partial overlap)", () => {
    const override = makeOverride({
      startDate: addDays(ANCHOR_DATE, 1).toISOString(),
      endDate: addDays(ANCHOR_DATE, 3).toISOString(),
      replacementEngineerId: "eng-cover",
    })
    // Day 5 is within the period but outside the override's range.
    const result = applyOverrides("eng-a", [override], addDays(ANCHOR_DATE, 5))
    expect(result).toEqual({ effectiveEngineerId: "eng-a", override: null })
  })

  it("picks the override with the latest createdAt when two overlap", () => {
    const older = makeOverride({
      id: "override-older",
      startDate: ANCHOR,
      endDate: addDays(ANCHOR_DATE, 6).toISOString(),
      replacementEngineerId: "eng-old",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    const newer = makeOverride({
      id: "override-newer",
      startDate: addDays(ANCHOR_DATE, 2).toISOString(),
      endDate: addDays(ANCHOR_DATE, 4).toISOString(),
      replacementEngineerId: "eng-new",
      createdAt: "2026-01-02T00:00:00.000Z",
    })
    const result = applyOverrides(
      "eng-a",
      [older, newer],
      addDays(ANCHOR_DATE, 3)
    )
    expect(result.effectiveEngineerId).toBe("eng-new")
    expect(result.override?.id).toBe("override-newer")

    // Order in the input array should not matter.
    const reversed = applyOverrides(
      "eng-a",
      [newer, older],
      addDays(ANCHOR_DATE, 3)
    )
    expect(reversed.effectiveEngineerId).toBe("eng-new")
  })
})

// ---------------------------------------------------------------------------
// getScheduleForRange
// ---------------------------------------------------------------------------

describe("getScheduleForRange", () => {
  const rotation = makeRotation()

  it("produces one entry per period across the range, with correct bounds", () => {
    const entries = getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      [],
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 20)
    )

    expect(entries).toHaveLength(3)
    expect(entries.map((e) => e.baseEngineerId)).toEqual([
      "eng-a",
      "eng-b",
      "eng-c",
    ])
    expect(entries.map((e) => e.effectiveEngineerId)).toEqual([
      "eng-a",
      "eng-b",
      "eng-c",
    ])
    expect(entries[0].periodIndex).toBe(0)
    expect(entries[0].periodStart).toBe(ANCHOR_DATE.toISOString())
    expect(entries[0].periodEnd).toBe(addDays(ANCHOR_DATE, 7).toISOString())
    expect(entries[1].periodStart).toBe(addDays(ANCHOR_DATE, 7).toISOString())
    expect(entries[2].periodStart).toBe(addDays(ANCHOR_DATE, 14).toISOString())
    entries.forEach((entry) => expect(entry.override).toBeNull())
  })

  it("applies an override only to the period(s) it covers", () => {
    const override = makeOverride({
      startDate: addDays(ANCHOR_DATE, 7).toISOString(),
      endDate: addDays(ANCHOR_DATE, 13).toISOString(),
      replacementEngineerId: "eng-fill-in",
      createdAt: "2026-01-06T00:00:00.000Z",
    })

    const entries = getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      [override],
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 20)
    )

    expect(entries[0].effectiveEngineerId).toBe("eng-a")
    expect(entries[0].override).toBeNull()
    expect(entries[1].effectiveEngineerId).toBe("eng-fill-in")
    expect(entries[1].override).toEqual(override)
    expect(entries[2].effectiveEngineerId).toBe("eng-c")
    expect(entries[2].override).toBeNull()
  })

  it("returns null base/effective ids when the rotation has no members", () => {
    const entries = getScheduleForRange(
      rotation,
      [],
      [],
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 7)
    )
    expect(entries.length).toBeGreaterThan(0)
    entries.forEach((entry) => {
      expect(entry.baseEngineerId).toBeNull()
      expect(entry.effectiveEngineerId).toBeNull()
    })
  })

  it("handles a single-day range within one period", () => {
    const entries = getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      [],
      addDays(ANCHOR_DATE, 2),
      addDays(ANCHOR_DATE, 2)
    )
    expect(entries).toHaveLength(1)
    expect(entries[0].baseEngineerId).toBe("eng-a")
  })
})

// ---------------------------------------------------------------------------
// effectiveAssignmentForDate
// ---------------------------------------------------------------------------

describe("effectiveAssignmentForDate", () => {
  const rotation = makeRotation()

  it("matches the base assignment when there are no overrides", () => {
    const entry = effectiveAssignmentForDate(
      rotation,
      THREE_VERSIONS,
      [],
      addDays(ANCHOR_DATE, 7)
    )
    expect(entry.periodIndex).toBe(1)
    expect(entry.baseEngineerId).toBe("eng-b")
    expect(entry.effectiveEngineerId).toBe("eng-b")
    expect(entry.override).toBeNull()
  })

  it("reflects an override covering the date", () => {
    const override = makeOverride({
      startDate: ANCHOR,
      endDate: addDays(ANCHOR_DATE, 6).toISOString(),
      replacementEngineerId: "eng-cover",
      createdAt: "2026-01-06T00:00:00.000Z",
    })
    const entry = effectiveAssignmentForDate(
      rotation,
      THREE_VERSIONS,
      [override],
      ANCHOR_DATE
    )
    expect(entry.baseEngineerId).toBe("eng-a")
    expect(entry.effectiveEngineerId).toBe("eng-cover")
    expect(entry.override).toEqual(override)
  })
})

// ---------------------------------------------------------------------------
// buildSwap
// ---------------------------------------------------------------------------

describe("buildSwap", () => {
  const rotation = makeRotation()

  it("builds two reciprocal overrides covering each engineer's full period", () => {
    const dateA = addDays(ANCHOR_DATE, 2) // period 0 -> base/effective eng-a
    const dateB = addDays(ANCHOR_DATE, 9) // period 1 -> base/effective eng-b

    const result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: [],
      engineerAId: "eng-a",
      engineerBId: "eng-b",
      dateA,
      dateB,
      swapGroupId: "swap-group-1",
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [coverForA, coverForB] = result.overrides

    expect(coverForA.startDate).toBe(ANCHOR_DATE.toISOString())
    expect(coverForA.endDate).toBe(addDays(ANCHOR_DATE, 6).toISOString())
    expect(coverForA.replacementEngineerId).toBe("eng-b")
    expect(coverForA.originalEngineerId).toBe("eng-a")
    expect(coverForA.swapGroupId).toBe("swap-group-1")

    expect(coverForB.startDate).toBe(addDays(ANCHOR_DATE, 7).toISOString())
    expect(coverForB.endDate).toBe(addDays(ANCHOR_DATE, 13).toISOString())
    expect(coverForB.replacementEngineerId).toBe("eng-a")
    expect(coverForB.originalEngineerId).toBe("eng-b")
    expect(coverForB.swapGroupId).toBe("swap-group-1")
  })

  it("shares the same swapGroupId across both overrides", () => {
    const result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: [],
      engineerAId: "eng-a",
      engineerBId: "eng-c",
      dateA: ANCHOR_DATE,
      dateB: addDays(ANCHOR_DATE, 14),
      swapGroupId: "swap-group-xyz",
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [coverForA, coverForB] = result.overrides
    expect(coverForA.swapGroupId).toBe(coverForB.swapGroupId)
    expect(coverForA.swapGroupId).toBe("swap-group-xyz")
  })

  it("rejects a swap where both dates fall in the same period", () => {
    const result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: [],
      engineerAId: "eng-a",
      engineerBId: "eng-a",
      dateA: addDays(ANCHOR_DATE, 1),
      dateB: addDays(ANCHOR_DATE, 5),
      swapGroupId: "swap-group-same",
    })
    expect(result.ok).toBe(false)
  })

  it("rejects a swap between an engineer and themselves", () => {
    const result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: [],
      engineerAId: "eng-a",
      engineerBId: "eng-a",
      dateA: ANCHOR_DATE,
      dateB: addDays(ANCHOR_DATE, 7),
      swapGroupId: "swap-group-self",
    })
    expect(result.ok).toBe(false)
  })

  it("rejects a swap naming an engineer who isn't effectively on call for that shift", () => {
    // eng-a's *base* slot is period 0, but nobody has swapped anything in —
    // eng-a is simply not on call for period 1.
    const result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: [],
      engineerAId: "eng-a",
      engineerBId: "eng-b",
      dateA: addDays(ANCHOR_DATE, 7), // period 1 -> effective eng-b, not eng-a
      dateB: addDays(ANCHOR_DATE, 14),
      swapGroupId: "swap-group-mismatch",
    })
    expect(result.ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// chained swaps — a second swap layered on an existing one
// ---------------------------------------------------------------------------

describe("chained swaps (regression)", () => {
  const rotation = makeRotation()
  const swap1CreatedAt = "2026-01-10T00:00:00.000Z"
  const swap2CreatedAt = "2026-01-11T00:00:00.000Z"

  // Swap 1: eng-a's period-0 shift <-> eng-c's period-2 shift.
  const swap1Result = buildSwap({
    rotation,
    versions: THREE_VERSIONS,
    overrides: [],
    engineerAId: "eng-a",
    engineerBId: "eng-c",
    dateA: ANCHOR_DATE,
    dateB: addDays(ANCHOR_DATE, 14),
    swapGroupId: "swap-1",
  })
  if (!swap1Result.ok) throw new Error("expected swap 1 to build")
  const swap1Overrides = swap1Result.overrides.map((o, i) =>
    makeOverride({ ...o, id: `swap1-${i}`, createdAt: swap1CreatedAt })
  )

  function effectiveSequence(overrides: Override[]) {
    return getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      overrides,
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 20)
    ).map((e) => e.effectiveEngineerId)
  }

  it("after the first swap, period 0 is covered by eng-c and period 2 by eng-a", () => {
    expect(effectiveSequence(swap1Overrides)).toEqual([
      "eng-c",
      "eng-b",
      "eng-a",
    ])
  })

  it("BUG (fixed): deriving the swap participant from the base round robin is rejected", () => {
    // This is exactly what the old, buggy UI sent: it picked "eng-a" for
    // period 0 because eng-a is period 0's *base* occupant — but eng-c is who
    // actually holds it after swap 1. Silently accepting this is what
    // produced the reported corruption (eng-a ends up on both period 1 and
    // period 2, eng-c disappears). The fix rejects it outright.
    const buggyEngineerA = computeBaseAssignment(
      rotation,
      THREE_VERSIONS,
      ANCHOR_DATE
    )
    expect(buggyEngineerA).toBe("eng-a") // the wrong answer the old UI used

    const swap2 = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: swap1Overrides,
      engineerAId: buggyEngineerA as string,
      engineerBId: "eng-b",
      dateA: ANCHOR_DATE,
      dateB: addDays(ANCHOR_DATE, 7),
      swapGroupId: "swap-2-buggy",
    })

    expect(swap2.ok).toBe(false)
  })

  it("FIX: deriving the swap participant from the effective schedule succeeds and stays correct", () => {
    const entriesAfterSwap1 = getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      swap1Overrides,
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 20)
    )
    // Who actually holds period 0 right now — this is what the fixed UI uses.
    const [currentShiftForEngC] = upcomingShiftsFor(
      entriesAfterSwap1,
      "eng-c",
      ANCHOR_DATE
    )
    expect(currentShiftForEngC.periodIndex).toBe(0)

    const swap2Result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: swap1Overrides,
      engineerAId: "eng-c",
      engineerBId: "eng-b",
      dateA: parseISO(currentShiftForEngC.periodStart),
      dateB: addDays(ANCHOR_DATE, 7),
      swapGroupId: "swap-2-fixed",
    })
    expect(swap2Result.ok).toBe(true)
    if (!swap2Result.ok) return

    const swap2Overrides = swap2Result.overrides.map((o, i) =>
      makeOverride({ ...o, id: `swap2-${i}`, createdAt: swap2CreatedAt })
    )
    const combined = [...swap1Overrides, ...swap2Overrides]

    expect(effectiveSequence(combined)).toEqual(["eng-b", "eng-c", "eng-a"])

    // The permutation invariant: chaining swaps never duplicates or drops an
    // engineer — it's always a rearrangement of the base assignment.
    const entries = getScheduleForRange(
      rotation,
      THREE_VERSIONS,
      combined,
      ANCHOR_DATE,
      addDays(ANCHOR_DATE, 20)
    )
    expect([...entries.map((e) => e.effectiveEngineerId)].sort()).toEqual(
      [...entries.map((e) => e.baseEngineerId)].sort()
    )
  })

  it("deleting the newest swap rolls back one step, not to the base order", () => {
    // Simulates "delete swap 2's overrides" — swap 1's rows are untouched.
    expect(effectiveSequence(swap1Overrides)).toEqual([
      "eng-c",
      "eng-b",
      "eng-a",
    ])
  })

  describe("isSwapGroupCurrent (gates Modify/Delete)", () => {
    const swap2Result = buildSwap({
      rotation,
      versions: THREE_VERSIONS,
      overrides: swap1Overrides,
      engineerAId: "eng-c",
      engineerBId: "eng-b",
      dateA: ANCHOR_DATE,
      dateB: addDays(ANCHOR_DATE, 7),
      swapGroupId: "swap-2-fixed",
    })
    if (!swap2Result.ok) throw new Error("expected swap 2 to build")
    const swap2Overrides = swap2Result.overrides.map((o, i) =>
      makeOverride({ ...o, id: `swap2-${i}`, createdAt: swap2CreatedAt })
    )
    const allOverrides = [...swap1Overrides, ...swap2Overrides]

    it("is true for the newest swap — modifying/deleting it is always safe", () => {
      expect(isSwapGroupCurrent(allOverrides, swap2Overrides)).toBe(true)

      // Proof it's safe: the replacement baseline (all overrides minus swap
      // 2's own rows) is exactly swap 1's state, and the pair a "Modify"
      // prefill would derive from it revalidates cleanly.
      const baseline = allOverrides.filter(
        (o) => !swap2Overrides.some((s2) => s2.id === o.id)
      )
      const entryP0 = effectiveAssignmentForDate(
        rotation,
        THREE_VERSIONS,
        baseline,
        ANCHOR_DATE
      )
      const entryP1 = effectiveAssignmentForDate(
        rotation,
        THREE_VERSIONS,
        baseline,
        addDays(ANCHOR_DATE, 7)
      )
      expect(entryP0.effectiveEngineerId).toBe("eng-c")
      expect(entryP1.effectiveEngineerId).toBe("eng-b")

      const revalidated = buildSwap({
        rotation,
        versions: THREE_VERSIONS,
        overrides: baseline,
        engineerAId: entryP0.effectiveEngineerId as string,
        engineerBId: entryP1.effectiveEngineerId as string,
        dateA: parseISO(entryP0.periodStart),
        dateB: parseISO(entryP1.periodStart),
        swapGroupId: "swap-2-modified",
      })
      expect(revalidated.ok).toBe(true)
    })

    it("is false for an earlier swap a later one has chained off — modifying/deleting it would corrupt the schedule", () => {
      // Swap 2 chained off swap 1's period-0 leg, so swap 1 is shadowed there
      // even though its period-2 leg is untouched.
      expect(isSwapGroupCurrent(allOverrides, swap1Overrides)).toBe(false)

      // Demonstrating *why* it must be gated: naively removing swap 1's rows
      // anyway (what an ungated Modify/Delete would do) reverts period 2 to
      // its base engineer (eng-c) — who swap 2 has since placed at period 1.
      // eng-c now covers two periods and eng-a covers none.
      const baseline = allOverrides.filter(
        (o) => !swap1Overrides.some((s1) => s1.id === o.id)
      )
      const entries = getScheduleForRange(
        rotation,
        THREE_VERSIONS,
        baseline,
        ANCHOR_DATE,
        addDays(ANCHOR_DATE, 20)
      )
      expect(entries.map((e) => e.effectiveEngineerId)).toEqual([
        "eng-b",
        "eng-c",
        "eng-c", // duplicate — this is the corruption being guarded against
      ])
    })
  })
})

// ---------------------------------------------------------------------------
// cadence and start-hour handling
// ---------------------------------------------------------------------------

describe("cadence and start-hour handling", () => {
  it("advances every 14 days for a biweekly cadence", () => {
    const rotation = makeRotation({ cadenceDays: 14 })
    expect(computeBaseAssignment(rotation, THREE_VERSIONS, ANCHOR_DATE)).toBe(
      "eng-a"
    )
    // day 13 is still period 0
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 13))
    ).toBe("eng-a")
    // day 14 rolls into period 1
    expect(
      computeBaseAssignment(rotation, THREE_VERSIONS, addDays(ANCHOR_DATE, 14))
    ).toBe("eng-b")
  })

  it("hands off at the anchor's start hour", () => {
    const rotation = makeRotation({
      anchorDate: "2026-01-05T10:00:00.000Z",
    })
    // one minute before the weekly handoff hour: still eng-a
    expect(
      computeBaseAssignment(
        rotation,
        THREE_VERSIONS,
        new Date("2026-01-12T09:59:00.000Z")
      )
    ).toBe("eng-a")
    // at the handoff hour: rolls to eng-b
    expect(
      computeBaseAssignment(
        rotation,
        THREE_VERSIONS,
        new Date("2026-01-12T10:00:00.000Z")
      )
    ).toBe("eng-b")
  })

  it("period bounds begin at the anchor hour", () => {
    const rotation = makeRotation({ anchorDate: "2026-01-05T10:00:00.000Z" })
    const bounds = getPeriodBounds(
      rotation,
      new Date("2026-01-07T00:00:00.000Z")
    )
    expect(bounds.periodStart.toISOString()).toBe("2026-01-05T10:00:00.000Z")
    expect(bounds.periodEnd.toISOString()).toBe("2026-01-12T10:00:00.000Z")
  })
})

// ---------------------------------------------------------------------------
// membership history
// ---------------------------------------------------------------------------

describe("membership history", () => {
  const rotation = makeRotation()
  const weeks = (n: number) => addDays(ANCHOR_DATE, n * 7)
  const baseIds = (versions: RotationMembershipVersion[]) =>
    [0, 1, 2, 3, 4].map((n) =>
      computeBaseAssignment(rotation, versions, weeks(n))
    )

  it("leaves periods before a new version unchanged", () => {
    const added = makeVersion(["eng-a", "eng-b", "eng-c", "eng-d"], {
      effectiveFrom: weeks(2).toISOString(),
    })

    const before = baseIds(THREE_VERSIONS)
    const after = baseIds([...THREE_VERSIONS, added])

    expect(before).toEqual(["eng-a", "eng-b", "eng-c", "eng-a", "eng-b"])
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2))
    expect(after.slice(2)).toEqual(["eng-c", "eng-d", "eng-a"])
  })

  it("applies the version's index offset", () => {
    const reordered = makeVersion(["eng-d", "eng-a", "eng-b", "eng-c"], {
      effectiveFrom: weeks(2).toISOString(),
      indexOffset: 1,
    })

    expect(baseIds([...THREE_VERSIONS, reordered]).slice(2)).toEqual([
      "eng-c",
      "eng-d",
      "eng-a",
    ])
  })

  it("starts a version at the first period that begins on or after it", () => {
    const later = makeVersion(["eng-x"], {
      effectiveFrom: addDays(weeks(2), 1).toISOString(),
    })

    // Period 2 began a day before the version, so it keeps the old list.
    expect(baseIds([...THREE_VERSIONS, later]).slice(2)).toEqual([
      "eng-c",
      "eng-x",
      "eng-x",
    ])
  })
})

// ---------------------------------------------------------------------------
// timezone correctness (DST)
// ---------------------------------------------------------------------------

import { TZDate } from "@date-fns/tz"

describe("timezone correctness", () => {
  it("keeps the handoff at the same wall-clock hour across a DST change", () => {
    // US DST springs forward on 2026-03-08. Anchor a weekly rotation at
    // 09:00 America/New_York on 2026-03-01 (EST).
    const rotation = makeRotation({
      anchorDate: new TZDate(
        2026,
        2, // March
        1,
        9,
        0,
        0,
        0,
        "America/New_York"
      ).toISOString(),
      timezone: "America/New_York",
      cadenceDays: 7,
    })

    // The next period starts after DST begins — still 09:00 local, not 10:00.
    const bounds = getPeriodBounds(
      rotation,
      new Date("2026-03-10T12:00:00.000Z")
    )
    const localStart = new TZDate(
      bounds.periodStart.getTime(),
      "America/New_York"
    )
    expect(localStart.getHours()).toBe(9)
    // And it is the 2026-03-08 handoff.
    expect(localStart.getDate()).toBe(8)
  })
})

// ---------------------------------------------------------------------------
// Membership versions
// ---------------------------------------------------------------------------

describe("versionInForce", () => {
  const first = makeVersion(["eng-a"])
  const second = makeVersion(["eng-b"], {
    effectiveFrom: "2026-02-02T00:00:00.000Z",
  })

  it("returns null without versions", () => {
    expect(versionInForce([], ANCHOR_DATE)).toBeNull()
  })

  it("picks the latest version effective by the date", () => {
    expect(
      versionInForce([second, first], new Date("2026-02-01T00:00:00Z"))
    ).toBe(first)
    expect(
      versionInForce([second, first], new Date("2026-02-02T00:00:00Z"))
    ).toBe(second)
  })

  it("uses the first version for dates before it", () => {
    expect(versionInForce([first, second], addDays(ANCHOR_DATE, -30))).toBe(
      first
    )
  })
})

describe("nextVersion", () => {
  const rotation = makeRotation()
  // Period 1 (Jan 12 to Jan 19). Under [a, b, c], period 2 belongs to eng-c.
  const now = new Date("2026-01-14T12:00:00Z")
  const boundary = "2026-01-19T00:00:00.000Z"
  const current = makeVersion(["eng-a", "eng-b", "eng-c"])

  it("applies the first list from the anchor when nobody was listed before", () => {
    const params = { rotation, engineerIds: ["eng-a"], now }
    expect(nextVersion({ ...params, versions: [] })).toEqual({
      effectiveFrom: ANCHOR,
      indexOffset: 0,
    })
    expect(nextVersion({ ...params, versions: [makeVersion([])] })).toEqual({
      effectiveFrom: ANCHOR,
      indexOffset: 0,
    })
  })

  it("starts at the end of the current period", () => {
    const { effectiveFrom } = nextVersion({
      rotation,
      versions: [current],
      engineerIds: ["eng-a", "eng-b", "eng-c", "eng-d"],
      now,
    })
    expect(effectiveFrom).toBe(boundary)
  })

  it("keeps the engineer who was next up next", () => {
    // [d, a, b, c]: eng-c sits at index 3, period 2 needs it there.
    expect(
      nextVersion({
        rotation,
        versions: [current],
        engineerIds: ["eng-d", "eng-a", "eng-b", "eng-c"],
        now,
      }).indexOffset
    ).toBe(1)
  })

  it("keeps the next-up engineer when the list is reordered", () => {
    // Period 2 must still be eng-c, now at index 1: (2 + indexOffset) % 3 = 1.
    expect(
      nextVersion({
        rotation,
        versions: [current],
        engineerIds: ["eng-a", "eng-c", "eng-b"],
        now,
      }).indexOffset
    ).toBe(2)
  })

  it("hands the turn to the nearest later engineer when the next-up one leaves", () => {
    // eng-c leaves; the old order continues with eng-a, now at index 0.
    expect(
      nextVersion({
        rotation,
        versions: [current],
        engineerIds: ["eng-a", "eng-b"],
        now,
      }).indexOffset
    ).toBe(0)
    // eng-c leaves from [a, b, c]; eng-a is at index 1 in [b, a].
    expect(
      nextVersion({
        rotation,
        versions: [current],
        engineerIds: ["eng-b", "eng-a"],
        now,
      }).indexOffset
    ).toBe(1)
  })

  it("ignores a version already queued for the same boundary", () => {
    const queued = makeVersion(["eng-x", "eng-y"], {
      effectiveFrom: boundary,
      indexOffset: 1,
    })
    const params = {
      rotation,
      engineerIds: ["eng-d", "eng-a", "eng-b", "eng-c"],
      now,
    }
    expect(nextVersion({ ...params, versions: [current, queued] })).toEqual(
      nextVersion({ ...params, versions: [current] })
    )
  })

  it("uses index offset 0 when everyone is removed", () => {
    expect(
      nextVersion({ rotation, versions: [current], engineerIds: [], now })
    ).toEqual({ effectiveFrom: boundary, indexOffset: 0 })
  })
})
