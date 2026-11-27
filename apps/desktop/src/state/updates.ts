import { signal } from "@preact/signals";
import { backend } from "../backend";
import { settings } from "./settings";
import { showToast } from "./ui";

// Auto-update from GitHub Releases. A new version is downloaded and installed in the
// background; it takes effect the next time the app starts (or straight away on "Restart now").

export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "current" }
  | { state: "ready"; version: string }
  | { state: "error"; message: string };

export const updateStatus = signal<UpdateStatus>({ state: "idle" });

export async function checkForUpdate(manual = false) {
  if (updateStatus.value.state === "checking" || updateStatus.value.state === "ready") return;
  updateStatus.value = { state: "checking" };
  try {
    const found = await backend.checkForUpdate();
    if (!found) {
      updateStatus.value = { state: "current" };
      if (manual) showToast(`${__APP_NAME__} is up to date`);
      return;
    }
    await backend.installUpdate();
    updateStatus.value = { state: "ready", version: found.version };
    showToast(`${__APP_NAME__} ${found.version} is ready`, {
      label: "Restart now",
      run: () => void backend.restart(),
    });
  } catch (err) {
    updateStatus.value = {
      state: "error",
      message: err instanceof Error ? err.message : String(err),
    };
    if (manual) showToast("Could not check for updates");
  }
}

/** Look for an update shortly after launch and then a few times a day. */
export function startUpdateChecks() {
  const run = () => {
    if (settings.value.autoUpdate) void checkForUpdate();
  };
  setTimeout(run, 4000);
  setInterval(run, 6 * 3_600_000);
}
