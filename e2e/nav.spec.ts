import { test, expect } from "@playwright/test"

test.describe("global nav", () => {
  test("shows the Artsy logo, the Orbit brand link, and a log out control", async ({
    page,
  }) => {
    await page.route("**/api/rotations", (route) => route.fulfill({ json: [] }))

    await page.goto("/")

    await expect(page.getByText("Log out")).toBeVisible()
    await expect(page.locator("header img").first()).toBeVisible()

    const brandLink = page.getByRole("link", { name: "Orbit" })
    await expect(brandLink).toBeVisible()
    await expect(brandLink).toHaveAttribute("href", "/")
    await expect(page.getByText("Orbit")).toBeVisible()
  })

  test("highlights the active section", async ({ page }) => {
    await page.route("**/api/engineers", (route) => route.fulfill({ json: [] }))

    await page.goto("/engineers")

    // The Engineers nav link's text is underlined when its section is active.
    const engineersText = page
      .getByRole("link", { name: "Engineers" })
      .locator("> *")
      .first()
    await expect(engineersText).toHaveCSS("text-decoration-line", "underline")
  })

  test("links to My Schedule and highlights it on that page", async ({
    page,
  }) => {
    await page.route(
      (url) => url.pathname === "/api/me/schedule",
      (route) => route.fulfill({ json: { engineer: null, shifts: [] } })
    )

    await page.goto("/my-schedule")

    const link = page.getByRole("link", { name: "My Schedule" })
    await expect(link).toHaveAttribute("href", "/my-schedule")
    await expect(link.locator("> *").first()).toHaveCSS(
      "text-decoration-line",
      "underline"
    )
  })
})
