import type { Dec } from "./decimal";
import type { Unit, ZoneRef } from "./types";

export type BinOp =
  "+" | "-" | "*" | "/" | "^" | "mod" | "and" | "or" | "xor" | "shl" | "shr" | "of" | "on" | "off";

export type NumberFormat = "hex" | "bin" | "oct" | "dec" | "sci" | "pct" | "unix" | "date" | "iso";

/** What follows `in` / `to` / `as`. Several readings may be possible until the value is known. */
export interface ConvTarget {
  units?: Unit[];
  zone?: ZoneRef;
  fmt?: NumberFormat;
  text: string;
}

export type Node =
  | { k: "num"; v: Dec; base?: 2 | 8 | 16 }
  | { k: "name"; name: string }
  | { k: "const"; name: "pi" | "e" | "phi" | "tau" }
  /** `e` × unit; a bare unit when `e` is null. `cands` lists the readings of an ambiguous word. */
  | { k: "unit"; e: Node | null; cands: Unit[] }
  | { k: "pct"; e: Node }
  | { k: "bin"; op: BinOp; a: Node; b: Node }
  /** Juxtaposition: multiplication (`2x`), or addition for mixed quantities (`5 ft 6 in`). */
  | { k: "adj"; a: Node; b: Node }
  | { k: "neg"; e: Node }
  | { k: "bitnot"; e: Node }
  | { k: "fact"; e: Node }
  | { k: "call"; fn: string; args: Node[]; user: boolean }
  | { k: "conv"; e: Node; target: ConvTarget }
  | { k: "agg"; fn: "sum" | "avg" | "prev" | "count" }
  /** `explicit` marks the `$AAPL` form, which is a ticker beyond doubt. */
  | { k: "live"; kind: "stock" | "index"; symbol: string; explicit?: boolean }
  | { k: "date"; y?: number; mo: number; d: number }
  | { k: "time"; h: number; m: number; s: number; zone?: ZoneRef }
  | { k: "now"; kw: "today" | "now" | "tomorrow" | "yesterday" | "time" }
  | { k: "relday"; which: "next" | "last" | "this"; dow: number }
  | { k: "relspan"; which: "next" | "last" | "this"; span: "week" | "month" | "year" }
  /** A date with a time of day: `tomorrow at 3pm`. */
  | { k: "at"; date: Node; time: Node }
  /** Now, shown in a zone: `Tokyo time`. */
  | { k: "zonenow"; zone: ZoneRef }
  | { k: "ratio"; op: "whatpct" | "ofwhat" | "onwhat" | "offwhat" | "pctchange"; a: Node; b: Node }
  /** `days until X`, `weeks since X`, `days between X and Y`. `units` null means "time until". */
  | { k: "span"; units: Unit[] | null; mode: "until" | "since" | "between"; a: Node; b?: Node }
  /** A duration applied to a date: `3 weeks from now`, `2 days ago`, `in 3 weeks`. */
  | { k: "shift"; dir: 1 | -1; amount: Node; base: Node | null };

export type Stmt =
  | { s: "blank" }
  | { s: "comment" }
  | { s: "header"; text: string }
  /** Prose: nothing to calculate. */
  | { s: "text" }
  /** A calculation that is not finished yet. */
  | { s: "incomplete" }
  | { s: "invalid"; message: string }
  | { s: "expr"; e: Node }
  | { s: "assign"; name: string; e: Node }
  | { s: "fndef"; name: string; params: string[]; body: Node }
  | { s: "solve"; eqs: { l: Node; r: Node }[]; forVars: string[] };
