import { currencyCatalog } from "@muny/engine";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { actions } from "../actions";
import { backend } from "../backend";
import { hotkeyFromEvent, SHORTCUTS } from "../lib/shortcuts";
import { shortcutLabel } from "../platform";
import { refreshKey, resetAssist } from "../state/assist";
import type { LocalAiStatus } from "../backend/types";
import { refreshDocs, syncFromDisk } from "../state/docs";
import {
  DEFAULT_SERVER_URL,
  LLM_MODELS,
  LLM_PROVIDERS,
  settings,
  STOCK_PROVIDERS,
  update,
  updateEngine,
  type AppSettings,
} from "../state/settings";
import { settingsTab, showToast } from "../state/ui";
import { updateStatus } from "../state/updates";
import { Dialog } from "./Dialog";

// ── small form pieces ──────────────────────────────────────────────────────────────────────

function Row(props: { label: string; hint?: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="row">
      <div class="row-text">
        <div class="row-label">{props.label}</div>
        {props.hint && <div class="row-hint">{props.hint}</div>}
      </div>
      {props.children}
    </div>
  );
}

function Switch(props: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label class="switch">
      <input
        type="checkbox"
        role="switch"
        aria-label={props.label}
        checked={props.checked}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      <span />
    </label>
  );
}

function Select<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <select
      class="select"
      aria-label={props.label}
      value={String(props.value)}
      onChange={(e) => {
        const picked = props.options.find((o) => String(o.value) === e.currentTarget.value);
        if (picked) props.onChange(picked.value);
      }}
    >
      {props.options.map((o) => (
        <option value={String(o.value)} key={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div class="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          key={o.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * An API key. It is handed to the shell, which stores it in the system keychain; the page only
 * ever learns whether one is stored, never the key itself.
 */
function SecretField(props: {
  name: string;
  label: string;
  hint: ComponentChildren;
  placeholder: string;
  /** Called after the key has been saved or removed. */
  onChange?: () => void;
}) {
  const [stored, setStored] = useState<boolean | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => void backend.hasSecret(props.name).then(setStored, () => setStored(false));
  useEffect(refresh, [props.name]);

  const save = async (value: string | null) => {
    setError(null);
    try {
      await backend.setSecret(props.name, value);
      setDraft("");
      refresh();
      props.onChange?.();
      showToast(value ? "Key saved in your keychain" : "Key removed");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div class="row" style={{ alignItems: "flex-start" }}>
      <div class="row-text">
        <div class="row-label">{props.label}</div>
        <div class="row-hint">{props.hint}</div>
        {error && (
          <div class="row-hint status-bad" role="alert">
            {error}
          </div>
        )}
      </div>
      {stored ? (
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span class="row-hint status-ok">Saved in your keychain</span>
          <button type="button" class="btn" onClick={() => void save(null)}>
            Remove
          </button>
        </div>
      ) : (
        <form
          style={{ display: "flex", gap: "6px" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) void save(draft.trim());
          }}
        >
          <input
            class="input"
            type="password"
            autocomplete="off"
            spellcheck={false}
            aria-label={props.label}
            placeholder={props.placeholder}
            value={draft}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <button type="submit" class="btn btn-primary" disabled={!draft.trim()}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}

/** Press the keys you want; the combination is tried straight away. */
function HotkeyField() {
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const combo = settings.value.quickEntryHotkey;

  const apply = async (next: string) => {
    const ok = await backend.setQuickEntryHotkey(next || null).catch(() => false);
    if (ok || !next) {
      update({ quickEntryHotkey: next });
      setProblem(null);
    } else {
      setProblem("That combination is taken by another app. The previous one is still active.");
      await backend.setQuickEntryHotkey(combo || null).catch(() => false);
    }
  };

  return (
    <Row
      label="Quick entry shortcut"
      hint={
        problem ? (
          <span class="status-bad" role="alert">
            {problem}
          </span>
        ) : (
          "Works from any app. Opens a one-line calculator; Enter copies the answer."
        )
      }
    >
      <button
        type="button"
        class="btn"
        aria-label={`Quick entry shortcut: ${combo ? shortcutLabel(combo) : "none"}. Press to change.`}
        style={{ minWidth: "132px" }}
        onClick={() => setRecording(true)}
        onBlur={() => setRecording(false)}
        onKeyDown={(e) => {
          if (!recording) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") return setRecording(false);
          if (e.key === "Backspace" || e.key === "Delete") {
            setRecording(false);
            return void apply("");
          }
          const next = hotkeyFromEvent(e);
          if (next) {
            setRecording(false);
            void apply(next);
          }
        }}
      >
        {recording ? "Press keys…" : combo ? shortcutLabel(combo) : "None"}
      </button>
    </Row>
  );
}

// ── panes ──────────────────────────────────────────────────────────────────────────────────

function General({ s }: { s: AppSettings }) {
  const [folder, setFolder] = useState("");
  useEffect(() => void backend.docsFolder().then(setFolder), []);
  const updates = updateStatus.value;
  return (
    <>
      <h3>Appearance</h3>
      <Row label="Theme">
        <Segmented
          label="Theme"
          value={s.theme}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          onChange={(theme) => update({ theme })}
        />
      </Row>
      <Row label="Text size" hint="The size of the sheet's text.">
        <Select
          label="Text size"
          value={s.fontSize}
          options={[12, 13, 14, 15, 16, 17, 18, 20, 22, 24].map((n) => ({
            value: n,
            label: `${n} px`,
          }))}
          onChange={(fontSize) => update({ fontSize })}
        />
      </Row>

      <h3>Sheets</h3>
      <Row
        label="Sheets folder"
        hint={
          <>
            <span class="mono">{folder}</span>
            <br />
            Sheets are plain text files, so a folder in iCloud Drive, Dropbox or OneDrive keeps them
            in sync.
          </>
        }
      >
        <div style={{ display: "flex", gap: "6px" }}>
          <button type="button" class="btn" onClick={() => void backend.revealDocsFolder()}>
            Show
          </button>
          <button
            type="button"
            class="btn"
            onClick={async () => {
              const picked = await backend.chooseDocsFolder();
              if (!picked) return;
              setFolder(picked);
              await refreshDocs();
              await syncFromDisk();
            }}
          >
            Choose…
          </button>
        </div>
      </Row>

      <h3>System</h3>
      <HotkeyField />
      <Row label="Open at login">
        <Switch
          label="Open at login"
          checked={s.launchAtLogin}
          onChange={(launchAtLogin) => {
            update({ launchAtLogin });
            void backend
              .setLaunchAtLogin(launchAtLogin)
              .catch(() => update({ launchAtLogin: !launchAtLogin }));
          }}
        />
      </Row>
      <Row
        label="Keep running when the window is closed"
        hint="The quick entry shortcut keeps working; quit from the menu bar or tray icon."
      >
        <Switch
          label="Keep running when the window is closed"
          checked={s.keepInTray}
          onChange={(keepInTray) => update({ keepInTray })}
        />
      </Row>
      <Row
        label="Update automatically"
        hint={
          updates.state === "ready"
            ? `Version ${updates.version} is installed and starts the next time you open the app.`
            : updates.state === "checking"
              ? "Checking for updates…"
              : updates.state === "error"
                ? `Could not check for updates: ${updates.message}`
                : `Version ${__APP_VERSION__}. New versions are downloaded from GitHub Releases.`
        }
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {updates.state === "ready" ? (
            <button type="button" class="btn btn-primary" onClick={() => void backend.restart()}>
              Restart now
            </button>
          ) : (
            <button
              type="button"
              class="btn"
              disabled={updates.state === "checking"}
              onClick={() => void actions.checkForUpdate(true)}
            >
              Check now
            </button>
          )}
          <Switch
            label="Update automatically"
            checked={s.autoUpdate}
            onChange={(autoUpdate) => update({ autoUpdate })}
          />
        </div>
      </Row>
    </>
  );
}

const FIAT = currencyCatalog()
  .filter((c) => !c.crypto)
  .map((c) => ({ value: c.code, label: `${c.code} — ${c.name}` }));

function Numbers({ s }: { s: AppSettings }) {
  const e = s.engine;
  return (
    <>
      <h3>Results</h3>
      <Row
        label="Decimal places"
        hint="Automatic shows two, or three significant digits below 1. Hover any result for full precision."
      >
        <Select
          label="Decimal places"
          value={e.decimals}
          options={[
            { value: "auto" as const, label: "Automatic" },
            ...[0, 1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({
              value: n as number | "auto",
              label: String(n),
            })),
          ]}
          onChange={(decimals) => updateEngine({ decimals })}
        />
      </Row>
      <Row label="Rounding" hint="What happens to a 5 in the last place.">
        <Select
          label="Rounding"
          value={e.rounding}
          options={[
            { value: "half-up", label: "Half up (2.5 → 3)" },
            { value: "half-even", label: "Half even (2.5 → 2)" },
          ]}
          onChange={(rounding) => updateEngine({ rounding })}
        />
      </Row>
      <Row label="Thousands separator">
        <Select
          label="Thousands separator"
          value={e.thousandsSep}
          options={[
            { value: ",", label: "Comma  1,234,567" },
            { value: ".", label: "Point  1.234.567" },
            { value: " ", label: "Space  1 234 567" },
            { value: "'", label: "Apostrophe  1'234'567" },
            { value: "", label: "None  1234567" },
          ]}
          onChange={(thousandsSep) =>
            updateEngine(
              thousandsSep === e.decimalSep
                ? { thousandsSep, decimalSep: thousandsSep === "," ? "." : "," }
                : { thousandsSep },
            )
          }
        />
      </Row>
      <Row
        label="Decimal separator"
        hint={
          e.decimalSep === ","
            ? "With a decimal comma, separate function arguments with a semicolon: max(1,5; 2)."
            : undefined
        }
      >
        <Select
          label="Decimal separator"
          value={e.decimalSep}
          options={[
            { value: ".", label: "Point  0.5" },
            { value: ",", label: "Comma  0,5" },
          ]}
          onChange={(decimalSep) =>
            updateEngine(
              decimalSep === e.thousandsSep
                ? { decimalSep, thousandsSep: decimalSep === "," ? "." : "," }
                : { decimalSep },
            )
          }
        />
      </Row>

      <h3>Defaults</h3>
      <Row
        label="Default currency"
        hint="What a bare $ means when it is a dollar currency, and the currency of loan and savings results."
      >
        <Select
          label="Default currency"
          value={e.defaultCurrency}
          options={FIAT}
          onChange={(defaultCurrency) => updateEngine({ defaultCurrency })}
        />
      </Row>
      <Row
        label="Angle unit"
        hint="How sin, cos and tan read a plain number. 30° and 2 rad always say what they mean."
      >
        <Segmented
          label="Angle unit"
          value={e.angleUnit}
          options={[
            { value: "rad", label: "Radians" },
            { value: "deg", label: "Degrees" },
          ]}
          onChange={(angleUnit) => updateEngine({ angleUnit })}
        />
      </Row>
      <Row label="Time format">
        <Segmented
          label="Time format"
          value={e.timeFormat}
          options={[
            { value: "12h", label: "3:00 pm" },
            { value: "24h", label: "15:00" },
          ]}
          onChange={(timeFormat) => updateEngine({ timeFormat })}
        />
      </Row>
      <Row label="CSS base size" hint="Pixels per em and rem, for conversions such as 2 em in px.">
        <Select
          label="CSS base size"
          value={e.cssBasePx}
          options={[10, 12, 14, 16, 18, 20, 24].map((n) => ({ value: n, label: `${n} px` }))}
          onChange={(cssBasePx) => updateEngine({ cssBasePx })}
        />
      </Row>
    </>
  );
}

function LiveData({ s }: { s: AppSettings }) {
  return (
    <>
      <h3>Refreshing</h3>
      <Row
        label="Refresh prices"
        hint={`While the window is in front. ${shortcutLabel("Mod+R")} refreshes at any time.`}
      >
        <Select
          label="Refresh prices"
          value={s.refreshSeconds}
          options={[
            { value: 0, label: "Only when asked" },
            { value: 15, label: "Every 15 seconds" },
            { value: 30, label: "Every 30 seconds" },
            { value: 60, label: "Every minute" },
            { value: 300, label: "Every 5 minutes" },
            { value: 900, label: "Every 15 minutes" },
          ]}
          onChange={(refreshSeconds) => update({ refreshSeconds })}
        />
      </Row>

      <h3>Currencies and crypto</h3>
      <div class="note">
        These need no setup. <b>Currencies</b> use the European Central Bank’s daily reference rates
        (through Frankfurter), with Coinbase and currency-api for currencies the ECB does not
        publish. <b>Crypto</b> prices come from Coinbase.
      </div>

      <h3>Stocks and indices</h3>
      <div class="note">
        These work with no setup, through <b>Yahoo Finance’s public feed</b>. Be aware of what that
        is: the feed is unofficial. Yahoo does not document it, its terms do not permit automated
        access without permission, prices may be delayed, and it can stop working without notice.
        When it does, you see the last saved price, marked as out of date. For something dependable,
        add a free key from one of the providers below; a key is always used first.
      </div>
      <Row
        label="Use Yahoo Finance’s public feed"
        hint="On unless you switch it off. With it off and no key saved, stock and index lines show no price."
      >
        <Switch
          label="Use Yahoo Finance’s public feed"
          checked={s.allowUnofficialStocks}
          onChange={(allowUnofficialStocks) => update({ allowUnofficialStocks })}
        />
      </Row>
      <Row label="Provider with a key" hint="Automatic uses whichever key you have saved.">
        <Select
          label="Stock price provider"
          value={s.stockProvider}
          options={STOCK_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={(stockProvider) => update({ stockProvider })}
        />
      </Row>
      <SecretField
        name="finnhub"
        label="Finnhub key"
        placeholder="Paste key"
        hint="finnhub.io · free for personal use · US shares"
      />
      <SecretField
        name="twelvedata"
        label="Twelve Data key"
        placeholder="Paste key"
        hint="twelvedata.com · free plan: 8 requests a minute, 800 a day"
      />
      <SecretField
        name="alphavantage"
        label="Alpha Vantage key"
        placeholder="Paste key"
        hint="alphavantage.co · free plan: 25 requests a day"
      />
      <div class="note">
        Index levels need a provider plan that includes them; without one they come from the Yahoo
        feed. Prices may be delayed. Nothing here is investment advice.
      </div>
    </>
  );
}

function Assist({ s }: { s: AppSettings }) {
  const changed = () => {
    void refreshKey();
    resetAssist();
  };
  return (
    <>
      <h3>Plain-English lines</h3>
      <div class="note">
        When a line is ordinary language that the calculator cannot read —{" "}
        <span class="mono">tip 18% on $64.50 split 3 ways</span> — an AI model can translate it into
        an expression, shown beside the line as <i>read as: …</i>. The app then does the arithmetic
        itself, so the answer is exact and you can see how it was reached.
      </div>
      <Row label="Translate lines with AI" hint="Has no effect until the choice below is set up.">
        <Switch
          label="Translate lines with AI"
          checked={s.llmEnabled}
          onChange={(llmEnabled) => {
            update({ llmEnabled });
            resetAssist();
          }}
        />
      </Row>
      <Row
        label="Where the AI runs"
        hint="Built-in, and LM Studio or Ollama, run on this computer for free. Anthropic needs your own key and is billed."
      >
        <Select
          label="Where the AI runs"
          value={s.llmProvider}
          options={LLM_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={(llmProvider) => {
            update({ llmProvider });
            changed();
          }}
        />
      </Row>
      {s.llmProvider === "builtin" && <BuiltInAi onChange={changed} />}
      {s.llmProvider === "server" && <LocalServer s={s} />}
      {s.llmProvider === "anthropic" && (
        <>
          <SecretField
            name="anthropic"
            label="Anthropic API key"
            placeholder="sk-ant-…"
            hint="From the Claude Console (platform.claude.com). Stored in your system keychain, never in a file, and never shown again. Usage is billed to your Anthropic account."
            onChange={changed}
          />
          <Row label="Model" hint="Opus is the most capable, Haiku the quickest and cheapest.">
            <Select
              label="Model"
              value={s.llmModel}
              options={LLM_MODELS.map((m) => ({ value: m.id as string, label: m.label }))}
              onChange={(llmModel) => {
                update({ llmModel });
                resetAssist();
              }}
            />
          </Row>
        </>
      )}
      <h3>What is sent, and when</h3>
      <div class="note">
        <b>Only</b> a line that the calculator could not read and that is written in words with a
        number or a question in it, after you have paused typing. With it go the <b>names</b> of any
        variables and functions on your sheet that the line mentions — never their values, never
        other lines, never the rest of the sheet.{" "}
        {s.llmProvider === "builtin" &&
          "It goes to the model running on this computer and nowhere else: the engine runs with network access switched off and answers only this computer."}
        {s.llmProvider === "server" && (
          <>
            It goes to the server at <span class="mono">{s.llmServerUrl}</span>. LM Studio and
            Ollama run on this computer; an address that points elsewhere sends the line there.
          </>
        )}
        {s.llmProvider === "anthropic" &&
          "It goes straight from this computer to Anthropic’s API using your key. With no key, nothing is ever sent."}
      </div>
      <div class="note">
        The model translates; it never calculates. A reading that contains any number you did not
        write — a price, a rate, a fact — is thrown away before you see it, and live prices always
        come from the app’s own data sources. Each reading is saved on this computer, so the same
        question is not asked twice.
      </div>
    </>
  );
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** Download, progress, and removal of the model that runs inside the app. */
function BuiltInAi(props: { onChange: () => void }) {
  const [status, setStatus] = useState<LocalAiStatus | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const refresh = () =>
    void backend.localAiStatus().then(
      (st) => {
        setStatus(st);
        setProgress(st.downloading);
      },
      () => setStatus(null),
    );
  useEffect(() => {
    refresh();
    return backend.onLocalAi((p) => {
      if (p) setProgress(p);
      else {
        setProgress(null);
        refresh();
        props.onChange();
      }
    });
  }, []);
  if (!status) return null;
  if (!status.supported)
    return (
      <div class="note">
        The built-in model is not available on this system. LM Studio or Ollama may be.
      </div>
    );
  const percent =
    progress && progress.total ? Math.floor((progress.done / progress.total) * 100) : 0;
  const hint = status.ready
    ? "Downloaded and checked. It starts with the first line it reads, and stops after 10 minutes without use to give its memory back."
    : progress
      ? `Downloading… ${percent}%${progress.total ? ` of ${gigabytes(progress.total)}` : ""}. It carries on if you close Settings.`
      : `A one-time download of ${gigabytes(status.remaining)}. It uses about 2 GB of memory while it works.`;
  return (
    <>
      <Row label={`Built-in model: ${status.model}`} hint={hint}>
        {status.ready ? (
          <button type="button" class="btn" onClick={() => void backend.localAiRemove()}>
            Remove
          </button>
        ) : progress ? (
          <button type="button" class="btn" onClick={() => void backend.localAiCancel()}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              setProgress({ done: 0, total: status.remaining });
              void backend.localAiDownload();
            }}
          >
            Download
          </button>
        )}
      </Row>
      {progress && (
        <div
          class="meter"
          role="progressbar"
          aria-label="Download progress"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div class="meter-fill" style={{ width: `${percent}%` }} />
        </div>
      )}
      {status.error && (
        <div class="row-hint status-bad" role="alert">
          {status.error}
        </div>
      )}
      <div class="note">
        The model is <b>Qwen3 1.7B</b> from Alibaba’s Qwen team (Apache 2.0 licence), run by{" "}
        <b>llama.cpp</b> (MIT licence). Both come from fixed addresses, are checked against
        fingerprints built into the app, and are kept in its data folder; Remove deletes them. A
        small model reads most everyday lines. When it misreads one, the reading beside the line
        shows how.
      </div>
    </>
  );
}

/** An OpenAI-compatible server on this computer, such as LM Studio or Ollama. */
function LocalServer({ s }: { s: AppSettings }) {
  const [address, setAddress] = useState(s.llmServerUrl);
  const [models, setModels] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const look = (url: string) => {
    setError(null);
    backend.serverModels(url).then(
      (list) => {
        setModels(list);
        if (list.length && !list.includes(settings.value.llmServerModel)) {
          update({ llmServerModel: list[0] });
          resetAssist();
        }
      },
      (err: unknown) => {
        setModels(null);
        setError(err instanceof Error ? err.message : String(err));
      },
    );
  };
  useEffect(() => look(s.llmServerUrl), []);
  return (
    <>
      <Row
        label="Server address"
        hint={
          <>
            LM Studio: <span class="mono">http://127.0.0.1:1234/v1</span> · Ollama:{" "}
            <span class="mono">http://127.0.0.1:11434/v1</span>. Start the server in that app first.
          </>
        }
      >
        <form
          style={{ display: "flex", gap: "6px" }}
          onSubmit={(e) => {
            e.preventDefault();
            const url = address.trim() || DEFAULT_SERVER_URL;
            setAddress(url);
            update({ llmServerUrl: url });
            resetAssist();
            look(url);
          }}
        >
          <input
            class="input"
            aria-label="Server address"
            spellcheck={false}
            value={address}
            onInput={(e) => setAddress(e.currentTarget.value)}
          />
          <button type="submit" class="btn">
            Connect
          </button>
        </form>
      </Row>
      {error && (
        <div class="row-hint status-bad" role="alert">
          {error}
        </div>
      )}
      {models &&
        (models.length ? (
          <Row
            label="Model"
            hint="Small models answer fastest. Qwen3 1.7B did well in Muny’s tests."
          >
            <Select
              label="Server model"
              value={s.llmServerModel}
              options={models.map((m) => ({ value: m, label: m }))}
              onChange={(llmServerModel) => {
                update({ llmServerModel });
                resetAssist();
              }}
            />
          </Row>
        ) : (
          <div class="note">
            The server has no chat models yet. Download one in LM Studio, or with{" "}
            <span class="mono">ollama pull</span>.
          </div>
        ))}
    </>
  );
}

function Keys() {
  const groups = [...new Set(SHORTCUTS.map((k) => k.group))];
  const quick = settings.value.quickEntryHotkey;
  return (
    <div class="cheats">
      {groups.map((group) => (
        <>
          <h3 key={group}>{group}</h3>
          {SHORTCUTS.filter((k) => k.group === group).map((k) => (
            <div class="cheat" key={k.id}>
              <span>{k.label}</span>
              <kbd>{shortcutLabel(k.keys)}</kbd>
            </div>
          ))}
          {/* The one shortcut that works from any app, and the one you can change. */}
          {group === "App" && quick && (
            <div class="cheat" key="quick">
              <span>Quick entry, from any app</span>
              <kbd>{shortcutLabel(quick)}</kbd>
            </div>
          )}
        </>
      ))}
    </div>
  );
}

export function AboutPane() {
  const link = (url: string, text: string) => (
    <a
      href={url}
      onClick={(e) => {
        e.preventDefault();
        void backend.openExternal(url);
      }}
    >
      {text}
    </a>
  );
  return (
    <div class="about">
      <div class="about-logo" aria-hidden="true" />
      <h3>{__APP_NAME__}</h3>
      <small>Version {__APP_VERSION__}</small>
      <p>{__APP_TAGLINE__}</p>
      <p>
        Free and open source under the MIT licence.{" "}
        {link(__APP_REPO_URL__, "Source code and releases")} ·{" "}
        {link(`${__APP_REPO_URL__}/issues`, "Report a problem")}
      </p>
      <div class="sources">
        <div class="note">
          <b>Data sources.</b> Exchange rates: European Central Bank reference rates via{" "}
          {link("https://frankfurter.dev", "Frankfurter")}; other currencies and crypto from{" "}
          {link("https://www.coinbase.com", "Coinbase")} and{" "}
          {link("https://github.com/fawazahmed0/exchange-api", "currency-api")}. Share and index
          prices: Yahoo Finance’s public feed, which is unofficial, may be delayed and can stop
          working; or the provider whose key you add (Finnhub, Twelve Data, Alpha Vantage). Company
          names: the Nasdaq Trader symbol directory. Nothing here is investment advice.
        </div>
        <div class="note">
          <b>Privacy.</b> No telemetry, no analytics, no account. The app talks to the price sources
          above, to GitHub to look for updates, and to Anthropic only if you add a key for AI
          translation.
        </div>
        <div class="note">
          <b>Fonts.</b> Inter by Rasmus Andersson and JetBrains Mono by JetBrains, both under the
          SIL Open Font License.
        </div>
      </div>
    </div>
  );
}

const TABS = [
  { id: "general", label: "General" },
  { id: "numbers", label: "Numbers" },
  { id: "data", label: "Live data" },
  { id: "ai", label: "AI assist" },
  { id: "keys", label: "Shortcuts" },
  { id: "about", label: "About" },
] as const;

export function Settings() {
  const s = settings.value;
  const tab = TABS.some((t) => t.id === settingsTab.value) ? settingsTab.value : "general";
  return (
    <Dialog title="Settings" onClose={actions.closePanel} flush>
      <div class="settings">
        <div
          class="settings-nav"
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
        >
          {TABS.map((t, i) => (
            <button
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls="settings-pane"
              data-autofocus={t.id === tab ? "" : undefined}
              key={t.id}
              onClick={() => (settingsTab.value = t.id)}
              onKeyDown={(e) => {
                const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next = TABS[(i + step + TABS.length) % TABS.length];
                settingsTab.value = next.id;
                document.getElementById(`settings-tab-${next.id}`)?.focus();
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div
          class="settings-pane"
          id="settings-pane"
          role="tabpanel"
          aria-labelledby={`settings-tab-${tab}`}
        >
          {tab === "general" && <General s={s} />}
          {tab === "numbers" && <Numbers s={s} />}
          {tab === "data" && <LiveData s={s} />}
          {tab === "ai" && <Assist s={s} />}
          {tab === "keys" && <Keys />}
          {tab === "about" && <AboutPane />}
        </div>
      </div>
    </Dialog>
  );
}

/** The shortcut cheat sheet on its own (Mod+/). */
export function ShortcutSheet() {
  return (
    <Dialog title="Shortcuts" onClose={actions.closePanel}>
      <Keys />
    </Dialog>
  );
}

export function About() {
  return (
    <Dialog title={`About ${__APP_NAME__}`} onClose={actions.closePanel}>
      <AboutPane />
    </Dialog>
  );
}
