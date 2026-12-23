import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { TUTORIAL_TEXT } from "../../src/ui/tutorialText";

const STEPS = ["explore", "inspect", "close", "compare", "guided", "reset", "export"];
const tour = (page: Page) => page.getByTestId("tutorial");

async function openPreview(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/");
  await expect(tour(page)).toHaveAttribute("data-step", "explore");
  return errors;
}

test("it opens by itself on a first visit, and ?tutorial=preview opens it even after completion", async ({ page }) => {
  await page.goto("/");
  await expect(tour(page)).toHaveAttribute("data-step", "explore");
  await page.getByTestId("tutorial-skip").click();
  await page.goto("/");
  await expect(page.getByTestId("explorer")).toBeVisible();
  await expect(tour(page)).toHaveCount(0);
  await page.goto("/?tutorial=preview");
  await expect(tour(page)).toHaveAttribute("data-step", "explore");
});

test("every step has real wording", () => {
  for (const { title, body } of Object.values(TUTORIAL_TEXT.steps)) {
    expect(title.length).toBeGreaterThan(3);
    expect(body.length).toBeGreaterThan(40);
    expect(`${title} ${body}`).not.toContain("[");
  }
});

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`${size.width}px: all seven steps highlight a visible control the panel does not cover, then stay finished`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size });
    const page = await context.newPage();
    const errors = await openPreview(page);
    for (const [index, id] of STEPS.entries()) {
      await expect(tour(page)).toHaveAttribute("data-step", id);
      await expect(tour(page)).toContainText(TUTORIAL_TEXT.steps[id as keyof typeof TUTORIAL_TEXT.steps].body);
      const spot = page.getByTestId("tutorial-spot");
      await expect(spot).toHaveAttribute("data-target", id);
      // The middle of the highlighted thing is on screen and not under the panel.
      await expect.poll(async () => {
        const s = await spot.boundingBox(); const t = await tour(page).boundingBox();
        if (!s || !t) return "missing";
        const x = s.x + s.width / 2; const y = s.y + s.height / 2;
        if (y < 0 || y > size.height || x < 0 || x > size.width) return `off screen ${Math.round(x)},${Math.round(y)}`;
        return x > t.x && x < t.x + t.width && y > t.y && y < t.y + t.height ? "covered" : "clear";
      }, { message: `step ${id}` }).toBe("clear");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), id).toBeLessThanOrEqual(0);
      if (index < STEPS.length - 1) await page.getByTestId("tutorial-next").click();
    }
    await expect(page.getByTestId("tutorial-next")).toHaveText("Finish");
    await page.getByTestId("tutorial-back").click();
    await expect(tour(page)).toHaveAttribute("data-step", "reset");
    await page.getByTestId("tutorial-next").click();
    await page.getByTestId("tutorial-next").click();
    await expect(tour(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("explorer")).toBeVisible();
    await expect(tour(page)).toHaveCount(0);
    await page.getByTestId("tutorial-open").click();
    await expect(tour(page)).toHaveAttribute("data-step", "explore");
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("a first visit does not steal focus or block the app, and Skip is remembered", async ({ page }) => {
  await openPreview(page);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.getByTestId("mode-free").click();
  await page.locator('[data-segment="SEG-H-0-1"]').click();
  await page.getByTestId("toggle-closure").click();
  await expect(page.getByTestId("explorer-map")).toHaveAttribute("data-closed", "SEG-H-0-1");
  await page.getByTestId("tutorial-skip").click();
  await expect(tour(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("explorer")).toBeVisible();
  await expect(tour(page)).toHaveCount(0);
});

test("keyboard: reopen, move through steps, and leave with Escape; no accessibility violations", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cascade.tutorial", "done"));
  await page.goto("/");
  await page.getByTestId("tutorial-open").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#xp-tour-title")).toBeFocused();
  await page.getByTestId("tutorial-next").focus();
  await page.keyboard.press("Enter");
  await expect(tour(page)).toHaveAttribute("data-step", "inspect");
  await expect(page.locator("#xp-tour-title")).toBeFocused();
  await expect(page.getByTestId("road-card")).toContainText("354");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(tour(page)).toHaveCount(0);
  await expect(page.getByTestId("tutorial-open")).toBeFocused();
});

test("a direct link to an experiment is not interrupted, and the first step leaves the experiment usable", async ({ page }) => {
  await page.goto("/#experiment/the-bridge");
  await expect(page.getByTestId("guided-panel")).toHaveAttribute("data-ready", "true");
  await expect(tour(page)).toHaveCount(0);
  await page.goto("/");
  await page.reload();
  await expect(tour(page)).toHaveAttribute("data-step", "explore");
  await expect(page.getByTestId("explorer")).toHaveAttribute("data-mode", "guided");
  await page.getByTestId("predict-unchanged").click();
  await page.getByTestId("guided-run").click();
  await expect(page.getByTestId("guided-reveal")).toBeVisible();
});
