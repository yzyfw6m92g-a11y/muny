import { expect, test, type Page } from "@playwright/test";

// What the app does, checked in both engines (WebKit is the macOS web view, Chromium the
// Windows one) against the in-browser stand-in for the desktop shell.

const asked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __asked?: { line: string }[] }).__asked ?? []);

async function open(page: Page, params: Record<string, string> = {}) {
  await page.goto(`/?${new URLSearchParams({ theme: "dark", ...params })}`);
  await page.locator(".cm-content").waitFor();
  if (params.llm) {
    // The welcome sheet has a plain-English line of its own. Let that be asked about first,
    // then start counting from nothing.
    await expect.poll(async () => (await asked(page)).length).toBe(1);
    await page.evaluate(() => {
      (window as unknown as { __asked: unknown[] }).__asked = [];
    });
  }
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

  test("sends the line and only the names it mentions, never their values", async ({ page }) => {
    await open(page, { llm: "1" });
    // (Not the welcome sheet's own examples, whose readings are already known.)
    await newSheet(
      page,
      "salary = $91,250\nrent = $1,450\nf(x) = 2x\n40 hours at $28 per hour\nmy salary plus a 5% raise",
    );
    await expect(page.locator("[data-ghost-line] b")).toHaveCount(2);
    const sent = await asked(page);
    expect(sent).toHaveLength(2);
    const byLine = Object.fromEntries(sent.map((s) => [s.line, s]));
    // The built-in AI is the default: nothing leaves the computer.
    expect(byLine["40 hours at $28 per hour"]).toMatchObject({
      provider: "builtin",
      variables: [],
      functions: [],
    });
    expect(byLine["my salary plus a 5% raise"]).toMatchObject({
      provider: "builtin",
      variables: ["salary"],
      functions: [],
    });
    expect(JSON.stringify(sent)).not.toContain("91");
    expect(JSON.stringify(sent)).not.toContain("1,450");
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
    await newSheet(page, "monthly payment on 400k at 6.5%");
    await page.keyboard.type(" over 30 years", { delay: 40 });
    await expect(page.locator("[data-ghost-line] b")).toHaveCount(1);
    // Moving around and typing elsewhere does not ask again.
    await page.keyboard.press("Enter");
    await page.keyboard.type("1 + 1");
    await page.waitForTimeout(1200);
    const sent = await asked(page);
    expect(sent.map((request) => request.line)).toEqual([
      "monthly payment on 400k at 6.5% over 30 years",
    ]);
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

const docNames = (page: Page) => page.locator(".doc-name").allTextContents();
const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? null);
const saved = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __saved?: { name: string; size: number } }).__saved ?? null,
  );
/** Open the "…" menu of a sheet in the sidebar and choose an item. */
async function sheetMenu(page: Page, sheet: string, item: string) {
  await page.locator(".doc", { hasText: sheet }).hover();
  await page.getByRole("button", { name: `Actions for ${sheet}`, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

test.describe("sheets", () => {
  test("create, rename, duplicate, pin and delete from the sidebar", async ({ page }) => {
    await open(page);
    const before = await docNames(page);
    await newSheet(page, "apples: 3 * $0.50");
    expect(await docNames(page)).toEqual([...before.slice(0, 1), "Untitled", ...before.slice(1)]);

    await sheetMenu(page, "Untitled", "Rename");
    const name = page.getByLabel("Sheet name");
    await name.fill("Groceries");
    await name.press("Enter");
    await expect(page.locator(".doc-name", { hasText: "Groceries" })).toHaveCount(1);
    await expect(page.locator(".titlebar-title")).toHaveText("Groceries");

    // A name that is taken is refused, with the reason.
    await sheetMenu(page, "Groceries", "Rename");
    await page.getByLabel("Sheet name").fill("Scratch");
    await page.getByLabel("Sheet name").press("Enter");
    await expect(page.getByRole("alert")).toContainText(/already/i);
    await page.getByLabel("Sheet name").press("Escape");

    await sheetMenu(page, "Groceries", "Duplicate");
    await expect(page.locator(".doc-name", { hasText: "Groceries copy" })).toHaveCount(1);
    expect(await results(page)).toEqual(["$1.50"]);

    await sheetMenu(page, "Groceries copy", "Pin to top");
    expect((await docNames(page)).slice(0, 2).sort()).toEqual(["Groceries copy", "Welcome"]);

    await sheetMenu(page, "Groceries copy", "Delete");
    await expect(page.locator(".doc-name", { hasText: "Groceries copy" })).toHaveCount(0);
    await expect(page.locator(".doc-name", { hasText: "Groceries" })).toHaveCount(1);
  });

  test("what is typed is saved, and still there after switching sheets", async ({ page }) => {
    await open(page);
    await newSheet(page, "kept = 41 + 1");
    await page.locator(".doc-name", { hasText: "Scratch" }).click();
    await expect(page.locator(".titlebar-title")).toHaveText("Scratch");
    await page.locator(".doc-name", { hasText: "Untitled" }).click();
    expect(await lines(page)).toEqual(["kept = 41 + 1"]);
    expect(await results(page)).toEqual(["42"]);
  });

  test("search looks through every sheet and opens the line it finds", async ({ page }) => {
    await open(page);
    await page.getByLabel("Search sheets").first().fill("hotel");
    const hit = page.locator(".hit").first();
    await expect(hit).toContainText("hotel");
    await hit.click();
    await expect(page.locator(".titlebar-title")).toHaveText("Trip to Lisbon");
    await page.getByLabel("Search sheets").first().fill("no such text anywhere");
    await expect(page.locator(".hit")).toHaveCount(0);
  });
});

test.describe("stock and index prices", () => {
  const stockLine = (page: Page) => page.locator(".cm-line", { hasText: /^AAPL$/ });

  test("work with no setup, and say where they come from", async ({ page }) => {
    await open(page);
    await page.locator(".doc-name", { hasText: "Trip to Lisbon" }).click();
    await expect(stockLine(page)).toHaveCount(1);
    const price = page.locator(".res-live", { hasText: "$231.42" });
    await expect(price).toHaveCount(1);
    await expect(page.locator(".banner")).toHaveCount(0);
    await price.hover();
    await expect(page.locator(".tooltip")).toContainText("Yahoo Finance");
  });

  test("a feed that stops answering falls back to saved prices, then suggests a key", async ({
    page,
  }) => {
    await open(page, { stocks: "down" });
    await page.locator(".doc-name", { hasText: "Trip to Lisbon" }).click();
    // First: the last saved price, marked as out of date. No interruption yet.
    await expect(page.locator(".res-stale", { hasText: "$231.42" })).toHaveCount(1);
    await expect(page.locator(".banner")).toHaveCount(0);
    // Still failing on the next refresh: now it is worth saying.
    await page.getByRole("button", { name: "Refresh prices" }).click();
    const banner = page.locator(".banner");
    await expect(banner).toContainText("could not be updated");
    await banner.getByRole("button", { name: "Add a key…" }).click();
    await expect(page.locator(".settings")).toContainText("Finnhub key");
    await page.keyboard.press("Escape");
    await banner.getByRole("button", { name: "Not now" }).click();
    await expect(banner).toHaveCount(0);
  });

  test("can be switched off, and back on from the notice", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator(".settings-nav").getByText("Live data", { exact: true }).click();
    await page.getByRole("switch", { name: "Use Yahoo Finance’s public feed" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".doc-name", { hasText: "Trip to Lisbon" }).click();
    const banner = page.locator(".banner");
    await expect(banner).toContainText("switched off");
    await expect(page.locator(".res-live", { hasText: "$231.42" })).toHaveCount(0);
    // Currencies never depended on it.
    await expect(page.locator(".res-live", { hasText: "€91.98" })).toHaveCount(1);
    await banner.getByRole("button", { name: "Turn on" }).click();
    await expect(page.locator(".res-live", { hasText: "$231.42" })).toHaveCount(1);
    await expect(banner).toHaveCount(0);
  });
});

test.describe("copy and export", () => {
  test("a click on a result copies it; shortcuts copy the line and the sheet", async ({ page }) => {
    await open(page, { platform: "windows" });
    await newSheet(page, "price = $1,200\nprice + 15%");
    await page.locator(".res-text", { hasText: "$1,380.00" }).click();
    await expect.poll(() => copied(page)).toBe("$1,380.00");
    await expect(page.locator(".toast")).toContainText("Copied");

    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+Shift+L");
    await expect.poll(() => copied(page)).toBe("price + 15% = $1,380.00");
    await page.keyboard.press("Control+Shift+A");
    await expect
      .poll(() => copied(page))
      .toBe("price = $1,200    $1,200.00\nprice + 15%       $1,380.00\n");
    await page.keyboard.press("Control+Shift+C");
    await expect.poll(() => copied(page)).toBe("$1,380.00");
  });

  for (const [label, extension] of [
    ["Text", "txt"],
    ["Markdown", "md"],
    ["CSV", "csv"],
    ["PDF", "pdf"],
  ]) {
    test(`exports as ${label}`, async ({ page }) => {
      await open(page, { platform: "windows" });
      await page.locator(".doc-name", { hasText: "Monthly budget" }).click();
      await page.locator(".cm-content").click();
      await page.keyboard.press("Control+e");
      await page.getByRole("menuitem", { name: `Export as ${label}…` }).click();
      await expect.poll(() => saved(page)).toMatchObject({ name: `Monthly budget.${extension}` });
      expect((await saved(page))!.size).toBeGreaterThan(extension === "pdf" ? 5000 : 40);
      await expect(page.locator(".toast")).toContainText(`Exported as ${label}`);
    });
  }
});

test.describe("keypad", () => {
  const press = async (page: Page, keys: string[]) => {
    for (const key of keys)
      await page.locator(".keys .key").getByText(key, { exact: true }).click();
  };
  const layout = (page: Page, name: string) => page.getByRole("tab", { name }).click();

  test("types into the sheet in all three layouts", async ({ page }) => {
    await open(page);
    await newSheet(page, "");
    await page.getByRole("button", { name: "Show keypad" }).click();

    await press(page, ["7", "×", "6", "↵"]);
    await press(page, ["√", "8", "1", ")", "+", "2", "xʸ", "3", "↵"]);
    await layout(page, "Scientific");
    await press(page, ["sin", "3", "0", "°", ")", "+", "ln", "e", ")", "↵"]);
    await press(page, ["5", "x!", "÷", "2", "x²", "↵"]);
    await layout(page, "Programmer");
    await press(page, ["0x", "F", "F", "AND", "0b", "1", "0", "1", "0", "↵"]);
    await press(page, ["2", "5", "5", "hex", "↵"]);
    await press(page, ["1", "<<", "4", "OR", "3"]);

    expect(await lines(page)).toEqual([
      "7 * 6",
      "sqrt(81) + 2^3",
      "sin(30°) + ln(e)",
      "5! / 2^2",
      "0xFF AND 0b1010",
      "255 in hex",
      "1 << 4 OR 3",
    ]);
    expect(await results(page)).toEqual(["42", "17", "1.5", "30", "10", "0xFF", "19"]);

    // AC clears the line, ⌫ deletes one character, and the caret never leaves the sheet.
    await press(page, ["⌫"]);
    expect((await lines(page)).at(-1)).toBe("1 << 4 OR ");
    await press(page, ["AC"]);
    expect((await lines(page)).at(-1)).toBe("");
    await page.keyboard.type("2 + 2");
    expect((await results(page)).at(-1)).toBe("4");
  });
});

test.describe("settings and shortcuts", () => {
  test("number settings change the results at once", async ({ page }) => {
    await open(page);
    await newSheet(page, "1234567.891 / 3\nsin(90)");
    // Two decimals, or three significant digits below 1; sin reads a plain number as radians.
    expect(await results(page)).toEqual(["411,522.63", "0.894"]);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator(".settings-nav").getByText("Numbers", { exact: true }).click();
    await page.getByLabel("Decimal places").selectOption("4");
    await page.getByLabel("Thousands separator").selectOption(" ");
    await page.getByRole("radio", { name: "Degrees" }).click();
    await page.keyboard.press("Escape");
    expect(await results(page)).toEqual(["411 522.6303", "1"]);
  });

  test("the theme follows the setting", async ({ page }) => {
    // No theme in the address, which would otherwise pin it for screenshots.
    await page.goto("/");
    await page.locator(".cm-content").waitFor();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("radio", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("shortcuts are the same on both platforms, with ⌘ swapped for Ctrl", async ({ page }) => {
    for (const [platform, mod] of [
      ["macos", "Meta"],
      ["windows", "Control"],
    ]) {
      await open(page, { platform });
      await page.locator(".cm-content").click();
      const count = (await docNames(page)).length;
      await page.keyboard.press(`${mod}+n`);
      await expect(page.locator(".doc-name")).toHaveCount(count + 1);
      await page.keyboard.press(`${mod}+k`);
      await expect(page.locator(".keys")).toBeVisible();
      await page.keyboard.press(`${mod}+k`);
      await expect(page.locator(".keys")).toHaveCount(0);
      await page.keyboard.press(`${mod}+Backslash`);
      await expect(page.locator(".sidebar")).toHaveCount(0);
      await page.keyboard.press(`${mod}+Backslash`);
      await expect(page.locator(".sidebar")).toBeVisible();
      await page.keyboard.press(`${mod}+/`);
      await expect(page.locator(".cheats")).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press(`${mod}+,`);
      await expect(page.locator(".settings")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".settings")).toHaveCount(0);
    }
  });
});

test.describe("quick entry", () => {
  test("calculates as you type; Enter copies the answer and clears the field", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 88 });
    await page.goto("/quick.html?theme=dark");
    const field = page.getByLabel("Calculation");
    await field.fill("2 hours 30 min in minutes");
    await expect(page.locator(".quick-result")).toHaveText("150 min");
    await field.press("Enter");
    await expect(page.locator(".quick-result")).toHaveText("Copied");
    expect(await copied(page)).toBe("150 min");
    await expect(field).toHaveValue("");
    // Nothing to copy: Enter does nothing, Escape clears.
    await field.fill("not a calculation");
    await field.press("Enter");
    expect(await copied(page)).toBe("150 min");
    await field.press("Escape");
    await expect(field).toHaveValue("");
  });
});
