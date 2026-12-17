import { test, expect, type Page } from "@playwright/test"

const engineer = {
  id: "e1",
  name: "Test User",
  email: "test@example.com",
  slackUserId: null,
  active: true,
  createdAt: "2026-01-01T00:00:00.000Z",
}

// Shifts in the first week of the current month, so the default Month view
// always shows them.
const now = new Date()
const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

const shift = (rotationId: string, rotationName: string) => ({
  rotationId,
  rotationName,
  timezone: "UTC",
  periodStart: new Date(monthStart).toISOString(),
  periodEnd: new Date(monthStart + WEEK_MS).toISOString(),
})

async function mockMySchedule(page: Page, response: unknown) {
  const requests: URL[] = []

  await page.route(
    (url) => url.pathname === "/api/me/schedule",
    (route) => {
      requests.push(new URL(route.request().url()))
      return route.fulfill({ json: response })
    }
  )

  return requests
}

test.describe("my schedule", () => {
  test("shows shifts from several rotations on the calendar", async ({
    page,
  }) => {
    const requests = await mockMySchedule(page, {
      engineer,
      shifts: [shift("rot-1", "Platform on-call"), shift("rot-2", "Support")],
    })

    await page.goto("/my-schedule")

    await expect(page.getByText("My Schedule").first()).toBeVisible()
    await expect(page.locator(".fc-dayGridMonth-button")).toHaveClass(
      /fc-button-active/
    )
    await expect(
      page.locator(".fc-event", { hasText: "Platform on-call" }).first()
    ).toBeVisible()
    await expect(
      page.locator(".fc-event", { hasText: "Support" }).first()
    ).toBeVisible()

    // The calendar asks for the window it displays.
    expect(requests[0].searchParams.get("start")).toBeTruthy()
    expect(requests[0].searchParams.get("end")).toBeTruthy()
  })

  test("places a shift on the day it starts in its rotation's timezone", async ({
    page,
  }) => {
    // 03:00 UTC on the 10th is still the 9th in New York (UTC-4 or UTC-5).
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 10, 3)
    await mockMySchedule(page, {
      engineer,
      shifts: [
        {
          rotationId: "rot-1",
          rotationName: "Platform on-call",
          timezone: "America/New_York",
          periodStart: new Date(start).toISOString(),
          periodEnd: new Date(start + WEEK_MS).toISOString(),
        },
      ],
    })

    await page.goto("/my-schedule")

    const month = String(now.getUTCMonth() + 1).padStart(2, "0")
    const ninth = `${now.getUTCFullYear()}-${month}-09`
    await expect(
      page.locator(`.fc-daygrid-day[data-date="${ninth}"] .fc-event`, {
        hasText: "Platform on-call",
      })
    ).toBeVisible()
  })

  test("fetches the new window when navigating to the next month", async ({
    page,
  }) => {
    const requests = await mockMySchedule(page, { engineer, shifts: [] })

    await page.goto("/my-schedule")
    await expect(page.locator(".fc")).toBeVisible()
    await expect.poll(() => requests.length).toBeGreaterThan(0)
    const firstStart = requests[0].searchParams.get("start")

    await page.locator(".fc-next-button").click()

    await expect
      .poll(() => requests[requests.length - 1].searchParams.get("start"))
      .not.toBe(firstStart)
  })

  test("opens the rotation when a shift is clicked", async ({ page }) => {
    await page.route("**/api/rotations/**", (route) =>
      route.fulfill({ status: 404, json: { error: "Not found" } })
    )
    await mockMySchedule(page, {
      engineer,
      shifts: [shift("rot-1", "Platform on-call")],
    })

    await page.goto("/my-schedule")
    await page
      .locator(".fc-event", { hasText: "Platform on-call" })
      .first()
      .click()

    await expect(page).toHaveURL("/rotations/rot-1")
  })

  test("shows an empty calendar when there are no shifts", async ({ page }) => {
    await mockMySchedule(page, { engineer, shifts: [] })

    await page.goto("/my-schedule")

    await expect(page.locator(".fc")).toBeVisible()
    await expect(page.locator(".fc-event")).toHaveCount(0)
  })

  test("explains when no engineer matches the sign-in email", async ({
    page,
  }) => {
    await mockMySchedule(page, { engineer: null, shifts: [] })

    await page.goto("/my-schedule")

    await expect(
      page.getByText("No engineer record uses your sign-in email")
    ).toBeVisible()
    await expect(
      page.getByRole("link", { name: "Go to Engineers" })
    ).toHaveAttribute("href", "/engineers")
    await expect(page.locator(".fc")).toHaveCount(0)
  })

  test("explains when the matching engineer is deactivated", async ({
    page,
  }) => {
    await mockMySchedule(page, {
      engineer: { ...engineer, active: false },
      shifts: [],
    })

    await page.goto("/my-schedule")

    await expect(
      page.getByText("Your engineer record is deactivated")
    ).toBeVisible()
    await expect(page.locator(".fc")).toHaveCount(0)
  })

  test("shows an error when the schedule fails to load", async ({ page }) => {
    await page.route(
      (url) => url.pathname === "/api/me/schedule",
      (route) => route.fulfill({ status: 500, json: { error: "Boom" } })
    )

    await page.goto("/my-schedule")

    await expect(page.getByText("Couldn't load your schedule")).toBeVisible()
  })
})
