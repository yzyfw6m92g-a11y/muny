import type { Stmt } from "./ast";
import type { EvalHost, Evaluator } from "./eval";
import { CalcError } from "./quantity";

export interface SolveLine {
  stmt: Extract<Stmt, { s: "solve" }>;
  /** The line being evaluated; the others are its neighbours in a possible system. */
  self: boolean;
}

export interface Solved {
  text?: string;
  full?: string;
  approx?: boolean;
  /** Shown instead of a result on the earlier lines of a system. */
  note?: string;
}

export function solveGroup(_lines: SolveLine[], _evaluator: Evaluator, _host: EvalHost): Solved {
  throw new CalcError("The solver arrives in milestone 5");
}
