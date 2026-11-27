import { actions } from "../actions";
import { backend } from "../backend";
import { isMac } from "../platform";
import { currentDoc } from "../state/docs";
import { priceStatus } from "../state/prices";
import { settings } from "../state/settings";
import { maximized } from "../state/ui";
import { Icon, IconButton } from "./Icon";

/**
 * The custom title bar: the same height and layout on both platforms. macOS keeps its native
 * traffic lights in the leading slot; Windows gets caption buttons drawn in the app's style.
 */
export function TitleBar() {
  const s = settings.value;
  return (
    <header class="titlebar" data-tauri-drag-region>
      <div class="titlebar-lead" data-tauri-drag-region>
        {!isMac && <span class="app-mark" aria-hidden="true" />}
      </div>
      <IconButton
        icon="sidebar"
        label={s.sidebarOpen ? "Hide sheets" : "Show sheets"}
        shortcut="Mod+\"
        pressed={s.sidebarOpen}
        onClick={actions.toggleSidebar}
      />
      <IconButton icon="plus" label="New sheet" shortcut="Mod+N" onClick={actions.newSheet} />
      <div class="titlebar-title" data-tauri-drag-region>
        <span>{currentDoc.value ?? __APP_NAME__}</span>
      </div>
      <div class="titlebar-actions">
        <IconButton
          icon="refresh"
          label="Refresh prices"
          shortcut="Mod+R"
          disabled={priceStatus.value.loading}
          onClick={() => void actions.refreshPrices()}
        />
        <IconButton
          icon="keypad"
          label={s.keypadOpen ? "Hide keypad" : "Show keypad"}
          shortcut="Mod+K"
          pressed={s.keypadOpen}
          onClick={actions.toggleKeypad}
        />
        <IconButton
          icon="keyboard"
          label="Shortcuts"
          shortcut="Mod+/"
          onClick={actions.openShortcuts}
        />
        <IconButton
          icon="settings"
          label="Settings"
          shortcut="Mod+,"
          onClick={() => actions.openSettings()}
        />
      </div>
      {!isMac && (
        <div class="caption">
          <button type="button" aria-label="Minimize" onClick={() => backend.minimize()}>
            <Icon name="minimize" />
          </button>
          <button
            type="button"
            aria-label={maximized.value ? "Restore" : "Maximize"}
            onClick={() => backend.toggleMaximize()}
          >
            <Icon name={maximized.value ? "restore" : "maximize"} />
          </button>
          <button
            type="button"
            class="caption-close"
            aria-label="Close"
            onClick={() => backend.closeWindow()}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
    </header>
  );
}
