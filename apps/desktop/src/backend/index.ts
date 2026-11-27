import { inTauri } from "../platform";
import { createMockBackend } from "./mock";
import { createTauriBackend } from "./tauri";
import type { Backend } from "./types";

export type * from "./types";

/** The desktop shell when running inside it, otherwise the in-memory browser backend. */
export const backend: Backend = inTauri ? createTauriBackend() : createMockBackend();
