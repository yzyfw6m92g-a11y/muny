import { expect, test, type Page } from "@playwright/test";

// What the app does, checked in both engines (WebKit is the macOS web view, Chromium the
// Windows one) against the in-browser stand-in for the desktop shell.

async function open(page: Page, params: Record<string, string> = {}) {
  await page.goto(`/?${new URLSearchParams({ theme: "dark", ...params })}`);
  await page.locator(".cm-content").waitFor();
}

/** Start a new sheet and type into it. */
async function newSheet(page: Page, text: string) {
  await page.getByRole("button", { name: "New sheet" }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.type(text);
}

const lines = (page: Page) =>
  page.locator(".cm-line").evaluateAll((els) =>
    els.map((el) => {
      // The text of the line itself, without anything drawn beside it.
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".ghost").forEach((ghost) => ghost.remove());
      return copy.textContent ?? "";
    }),
  );
const results = (page: Page) => page.locator(".res-text").allTextContents();
const asked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __asked?: { line: string }[] }).__asked ?? []);

test.describe("AI assist", () => {
  test("reads a plain-English line, shows how, and Tab takes the reading", async ({ page }) => {
    await open(page, { llm: "1" });
    await newSheet(page, "tip 18% on $64.50 split 3 ways");
    const ghost = page.locator("[data-ghost-line]");
    await expect(ghost.locator("b")).toHaveText("($64.50 + 18%) / 3");
    await expect(ghost).toContainText("AI");
    expect(await results(page)).toEqual(["$25.37"]);

    await page.keyboard.press("Tab");
    await expect(ghost).toHaveCount(0);
    expect(await lines(page)).toEqual(["($64.50 + 18%) / 3"]);
    expect(await results(page)).toEqual(["$25.37"]);
  });

  test("a click on the reading takes it too", async ({ page }) => {
    await open(page, { llm: "1" });
    await newSheet(page, "40 hours at $28 per hour");
    await page.locator("[data-ghost-line][role=button]").click();
    await expect(page.locator("[data-ghost-line]")).toHaveCount(0);
    expect(await lines(page)).toEqual(["$28/hour * 40 hours"]);
    expect(await results(page)).toEqual(["$1,120.00"]);
  });

  test("sends the line and the names on the sheet, never their values", async ({ page }) => {
    await open(page, { llm: "1" });
    await newSheet(page, "salary = $91,250\nf(x) = 2x\ntip 18% on $64.50 split 3 ways");
    await expect(page.locator("[data-ghost-line] b")).toHaveCount(1);
    const sent = await asked(page);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      line: "tip 18% on $64.50 split 3 ways",
      variables: ["salary"],
      functions: ["f(x)"],
      model: "claude-opus-5-5",
    });
    expect(JSON.stringify(sent)).not.toContain("91");
  });

  test("throws away a reading that brings in a number of its own", async ({ page }) => {
    await open(page, { llm: "1" });
    // The stand-in answers this with `3 * $0.79`: a price nobody typed.
    await newSheet(page, "what is 3 apples at the usual price");
    await expect.poll(async () => (await asked(page)).length).toBe(1);
    await page.waitForTimeout(600);
    await expect(page.locator("[data-ghost-line]")).toHaveCount(0);
    expect(await results(page)).toEqual([]);
  });

  test("waits for typing to pause, and asks about a line once", async ({ page }) => {
    await open(page, { llm: "1" });
    await newSheet(page, "tip 18% on $64.50");
    await page.keyboard.type(" split 3 ways", { delay: 40 });
    await expect(page.locator("[data-ghost-line] b")).toHaveCount(1);
    // Moving around and typing elsewhere does not ask again.
    await page.keyboard.press("Enter");
    await page.keyboard.type("1 + 1");
    await page.waitForTimeout(1200);
    const sent = await asked(page);
    expect(sent.map((request) => request.line)).toEqual(["tip 18% on $64.50 split 3 ways"]);
  });

  test("is entirely off without a key", async ({ page }) => {
    await open(page);
    await newSheet(page, "tip 18% on $64.50 split 3 ways");
    await page.waitForTimeout(1500);
    expect(await asked(page)).toEqual([]);
    await expect(page.locator("[data-ghost-line]")).toHaveCount(0);
    expect(await results(page)).toEqual([]);
    // Everything else still works.
    await page.keyboard.press("Enter");
    await page.keyboard.type("20% of 150");
    expect(await results(page)).toEqual(["30"]);
  });

  test("is off when switched off, even with a key", async ({ page }) => {
    await open(page, { llm: "1" });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator(".settings-nav").getByText("AI assist", { exact: true }).click();
    await page.getByRole("switch", { name: "Translate lines with AI" }).click();
    await page.keyboard.press("Escape");
    await newSheet(page, "tip 18% on $64.50 split 3 ways");
    await page.waitForTimeout(1500);
    expect(await asked(page)).toEqual([]);
    await expect(page.locator("[data-ghost-line]")).toHaveCount(0);
  });
});
