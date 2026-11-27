import { describe, expect, it } from "vitest";
import { evaluateSheet, Sheet, totalOf, type QuoteState, type Value } from "../src/index";
import { FIXED_NOW, FIXTURE_QUOTES, makeEnv, priceBook } from "./fixtures";

const lines = (text: string) => text.trim().split("\n");

describe("incremental evaluation", () => {
  const base = lines(`
a = 10
b = a * 2
c = 5
d = c + 1
unrelated = 7
b + d
sum
`);

  it("recomputes only the lines an edit can affect", () => {
    const sheet = new Sheet();
    const env = makeEnv();
    expect(sheet.evaluateLines(base, env).recomputed).toBe(base.length);
    expect(sheet.evaluateLines(base, env).recomputed).toBe(0);

    // Changing `a` touches a, b, `b + d` and the block total — not c, d or unrelated.
    const edited = [...base];
    edited[0] = "a = 11";
    const r = sheet.evaluateLines(edited, env);
    expect(r.recomputed).toBe(4);
    expect(r.lines[1].text).toBe("22");
    expect(r.lines[5].text).toBe("28");
  });

  it("keeps lines cached when an edit does not change a value", () => {
    const sheet = new Sheet();
    const env = makeEnv();
    sheet.evaluateLines(base, env);
    const edited = [...base];
    edited[0] = "a = 5 + 5";
    // Only the edited line itself: its value is still 10, so nothing below moves.
    expect(sheet.evaluateLines(edited, env).recomputed).toBe(1);
  });

  it("survives inserting a line at the top", () => {
    const sheet = new Sheet();
    const env = makeEnv();
    sheet.evaluateLines(base, env);
    const r = sheet.evaluateLines(["// note", ...base], env);
    // The comment is new and the block total sees a different block; the rest is reused.
    expect(r.recomputed).toBeLessThanOrEqual(2);
    // 10 + 20 + 5 + 6 + 7 + 26
    expect(r.lines[7].text).toBe("74");
  });

  it("re-evaluates when a name changes meaning", () => {
    const sheet = new Sheet();
    const env = makeEnv();
    expect(sheet.evaluateLines(["3 m"], env).lines[0].text).toBe("3 m");
    const r = sheet.evaluateLines(["m = 5", "3 m"], env);
    expect(r.lines[1].text).toBe("15");
  });

  it("re-evaluates live lines when a price changes, and only those", () => {
    const sheet = new Sheet();
    const src = ["x = 2", "x * 3", "10 AAPL", "prev in EUR"];
    expect(sheet.evaluateLines(src, makeEnv()).lines[2].text).toBe("$2,300.00");
    const quotes: Record<string, QuoteState> = {
      ...FIXTURE_QUOTES,
      "STOCK:AAPL": { price: 250, currency: "USD", ts: FIXED_NOW, source: "fixture" },
    };
    const versions = (key: string) => (key === "STOCK:AAPL" ? 2 : 1);
    const env = makeEnv({}, { prices: { get: (k) => quotes[k], version: versions } });
    const r = sheet.evaluateLines(src, env);
    expect(r.recomputed).toBe(2);
    expect(r.lines[2].text).toBe("$2,500.00");
    expect(r.lines[3].text).toBe("€2,272.73");
  });

  it("re-evaluates clock lines when the minute or day changes", () => {
    const sheet = new Sheet();
    const src = ["now", "today", "1 + 1"];
    sheet.evaluateLines(src, makeEnv());
    expect(sheet.evaluateLines(src, makeEnv({}, { now: FIXED_NOW + 20_000 })).recomputed).toBe(0);
    expect(sheet.evaluateLines(src, makeEnv({}, { now: FIXED_NOW + 60_000 })).recomputed).toBe(1);
    expect(sheet.evaluateLines(src, makeEnv({}, { now: FIXED_NOW + 86_400_000 })).recomputed).toBe(
      2,
    );
  });

  it("re-evaluates everything when settings change", () => {
    const sheet = new Sheet();
    sheet.evaluateLines(["1/3"], makeEnv());
    expect(sheet.evaluateLines(["1/3"], makeEnv({ decimals: 5 })).lines[0].text).toBe("0.33333");
  });

  it("handles duplicate lines independently", () => {
    const r = evaluateSheet("x = 1\nx + 1\nx = 5\nx + 1", makeEnv());
    expect(r.lines.map((l) => l.text)).toEqual(["1", "2", "5", "6"]);
  });
});

describe("live data on results", () => {
  it("lists the quotes a result used, directly and through variables", () => {
    const r = evaluateSheet("shares = 10 AAPL\nshares in EUR\n1 + 1", makeEnv());
    expect(r.lines[0].live?.map((x) => x.key)).toEqual(["STOCK:AAPL"]);
    expect(r.lines[1].live?.map((x) => x.key).sort()).toEqual(["FX:EUR", "STOCK:AAPL"]);
    expect(r.lines[2].live).toBeUndefined();
    expect(r.liveKeys.sort()).toEqual(["FX:EUR", "STOCK:AAPL"]);
  });

  it("marks results that rest on stale quotes", () => {
    const r = evaluateSheet("OLD\nAAPL", makeEnv());
    expect(r.lines[0].stale).toBe(true);
    expect(r.lines[1].stale).toBe(false);
  });

  it("passes staleness on to lines that depend on a stale result", () => {
    const sheet = new Sheet();
    const src = ["cost = 100 EUR in USD", "prev / 2", "cost * 3", "sum"];
    const fresh = sheet.evaluateLines(src, makeEnv());
    expect(fresh.lines.map((l) => l.stale)).toEqual([false, false, false, false]);
    // The rate can no longer be refreshed: same number, now marked stale.
    const quotes: Record<string, QuoteState> = {
      ...FIXTURE_QUOTES,
      "FX:EUR": { ...(FIXTURE_QUOTES["FX:EUR"] as object), stale: true } as QuoteState,
    };
    const offline = makeEnv(
      {},
      { prices: { get: (k) => quotes[k], version: (k) => (k === "FX:EUR" ? 2 : 1) } },
    );
    const stale = sheet.evaluateLines(src, offline);
    expect(stale.lines.map((l) => l.text)).toEqual(fresh.lines.map((l) => l.text));
    expect(stale.lines.map((l) => l.stale)).toEqual([true, true, true, true]);
  });

  it("reports the keys a pending line is waiting for", () => {
    const r = evaluateSheet("10 LOAD in EUR\nsum", makeEnv());
    expect(r.lines[0].kind).toBe("pending");
    expect(r.needed).toEqual(["STOCK:LOAD"]);
    // A total over a pending line waits too instead of silently leaving it out.
    expect(r.lines[1].kind).toBe("pending");
  });

  it("needs no exchange rate when the currencies match", () => {
    const empty = makeEnv({}, { prices: priceBook({}) });
    const r = evaluateSheet("$5 + $7\n100 EUR * 2\n100 EUR in EUR\n100 EUR in USD", empty);
    expect(r.lines.slice(0, 3).map((l) => l.text)).toEqual(["$12.00", "€200.00", "€100.00"]);
    expect(r.lines[3].kind).toBe("pending");
    expect(r.needed).toEqual(["FX:EUR"]);
  });
});

describe("stock prices without a data source", () => {
  const noSource = (isKnownTicker?: (s: string) => boolean) =>
    makeEnv(
      {},
      {
        prices: {
          get: (key) =>
            key.startsWith("STOCK:") || key.startsWith("INDEX:")
              ? { error: "no_source" }
              : FIXTURE_QUOTES[key],
          version: () => 1,
        },
        isKnownTicker,
      },
    );

  it("flags lines that need a source, so the app can offer one", () => {
    const r = evaluateSheet("10 AAPL\n$AAPL\nS&P 500\n100 USD in EUR", noSource());
    expect(r.lines.slice(0, 3).map((l) => [l.kind, l.needsSource])).toEqual([
      ["error", true],
      ["error", true],
      ["error", true],
    ]);
    // (Only possible once the user has switched the built-in feed off and saved no key.)
    expect(r.lines[0].message).toContain("switched off");
    // Currencies keep working: they need no choice.
    expect(r.lines[3].text).toBe("€90.91");
  });

  it("does not mistake a word in capitals for a ticker", () => {
    const known = (s: string) => s === "AAPL";
    const r = evaluateSheet("AAPL\nTODO\n$TODO", noSource(known));
    expect(r.lines.map((l) => l.kind)).toEqual(["error", "empty", "error"]);
  });

  it("re-evaluates when the symbol list arrives", () => {
    const sheet = new Sheet();
    const before = sheet.evaluateLines(["TODO"], { ...noSource(), epoch: 0 });
    expect(before.lines[0].kind).toBe("error");
    const after = sheet.evaluateLines(["TODO"], { ...noSource(() => false), epoch: 1 });
    expect(after.lines[0].kind).toBe("empty");
  });
});

describe("result details", () => {
  it("gives full precision for hover", () => {
    const r = evaluateSheet("1/3\npi\n2^100\n$10/3\n0.1 + 0.2", makeEnv());
    expect(r.lines[0].full).toBe("0.33333333333333333333");
    expect(r.lines[1].full).toBe("3.1415926535897932385");
    // 31 digits: one more than the engine vouches for, so the hover shows the 30 it trusts.
    expect(r.lines[2].full).toBe("1.26765060022822940149670320538e30");
    expect(evaluateSheet("2^69", makeEnv()).lines[0].full).toBe("590,295,810,358,705,651,712");
    expect(r.lines[3].full).toBe("$3.3333333333333333333");
    expect(r.lines[4].full).toBe("0.3");
  });

  it("shows fewer digits for values worked out from live prices", () => {
    // A quote is good to a handful of digits; twenty digits of the quotient would be noise.
    const r = evaluateSheet(
      "100 USD in EUR\n1 BTC in EUR\n3,000,000,000,000 USD in EUR",
      makeEnv(),
    );
    expect(r.lines[0].full).toBe("€90.90909091");
    expect(r.lines[1].full).toBe("€86,363.63636");
    // However large the amount, a few decimals remain.
    expect(r.lines[2].full).toBe("€2,727,272,727,272.7273");
  });

  it("flags prose with numbers or a question as translatable, and nothing else", () => {
    const r = evaluateSheet(
      [
        "how much are 12 shares of nvidia in pounds",
        "tip 18% on $64.50 split 3 ways",
        "what time is it in tokyo",
        "Trip to Lisbon",
        "Groceries",
        "5 + 5",
        "5 +",
      ].join("\n"),
      makeEnv(),
    );
    expect(r.lines.map((l) => l.language === true)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("lists the names a sheet defines", () => {
    const r = evaluateSheet("rate = 5%\nf(x, y) = x + y", makeEnv());
    expect(r.symbols).toEqual([
      { name: "rate", kind: "var", line: 0, detail: "5%" },
      { name: "f", kind: "fn", line: 1, detail: "f(x, y)" },
    ]);
  });

  it("marks headers and blank lines as block boundaries", () => {
    const r = evaluateSheet("# Title\n1\n\n2", makeEnv());
    expect(r.lines.map((l) => l.boundary === true)).toEqual([true, false, true, false]);
  });

  it("highlights tokens by meaning", () => {
    const src = "cost = 3 km * $5 + f(2) + AAPL // note";
    const r = evaluateSheet(`f(x) = x\n${src}`, makeEnv());
    const classes = r.lines[1].spans.map((s) => `${src.slice(s.from, s.to)}:${s.cls}`);
    expect(classes).toContain("cost:variable");
    expect(classes).toContain("3:number");
    expect(classes).toContain("km:unit");
    expect(classes).toContain("$:currency");
    expect(classes).toContain("f:function");
    expect(classes).toContain("AAPL:ticker");
    expect(classes).toContain("// note:comment");
    const header = evaluateSheet("# Trip", makeEnv()).lines[0].spans;
    expect(header).toEqual([{ from: 0, to: 6, cls: "header" }]);
    const label = evaluateSheet("food: 60 EUR * 5", makeEnv()).lines[0].spans;
    expect(label[0]).toEqual({ from: 0, to: 5, cls: "label" });
    expect(label.some((s) => s.cls === "currency" && s.from === 9)).toBe(true);
  });
});

describe("totals", () => {
  it("adds up a selection, converting mixed currencies", () => {
    const env = makeEnv();
    const r = evaluateSheet("$100\n€50\n3 days\ntoday", env);
    const money = r.lines.slice(0, 2).map((l) => l.value as Value);
    expect(totalOf(money, env)?.text).toBe("$155.00");
    expect(totalOf(money, env, "avg")?.text).toBe("$77.50");
    // Things that cannot be added give no total rather than a wrong one.
    expect(totalOf([r.lines[0].value!, r.lines[2].value!], env)).toBeUndefined();
    expect(totalOf([r.lines[3].value!], env)).toBeUndefined();
  });
});
