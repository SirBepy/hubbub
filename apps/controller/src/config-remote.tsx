import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Minus } from "@phosphor-icons/react/dist/csr/Minus";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { CaretDown } from "@phosphor-icons/react/dist/csr/CaretDown";
import { GlowButton, NeutralButton, colorHex, useInjectedStyles, vibrate } from "@hubbub/ui";
import { visibleSettingsFields, type SettingsField } from "@hubbub/sdk";
import { configControlKind, stepValue, stepperOptions } from "./config-controls";

// Rows past this one land with the last stagger step, so the list finishes arriving inside ~250ms.
const ROW_STAGGER_CAP = 4;

/** The host's phone holds every setting at once, each with its own control; the TV only shows
 * the result (screen/config-panel.tsx). Non-host phones just wait - the relay honours only the
 * host's configSet. `fields` is the whole schema: a field whose showIf is unmet stays mounted but
 * collapsed, so revealing or hiding it animates instead of popping the rows below it. */
export function ConfigRemote({
  gameName,
  fields,
  values,
  isHost,
  error,
  starting = false,
  onSet,
  onConfirm,
  onCancel,
}: {
  gameName: string;
  fields: SettingsField[];
  values: Record<string, string>;
  isHost: boolean;
  error?: string;
  /** Start was pressed and the relay has not answered yet. */
  starting?: boolean;
  onSet: (field: string, value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useInjectedStyles("hb-config-remote", CONFIG_REMOTE_CSS);

  if (!isHost) {
    return (
      <main className="hb-anim-deal" style={page}>
        <div style={waiting}>
          <div style={waitingTitle}>Configuring {gameName}</div>
          <div style={waitingSub}>Watch the TV - the host is setting things up</div>
        </div>
      </main>
    );
  }

  const visible = new Set(visibleSettingsFields(fields, values).map((f) => f.key));
  let shownIndex = 0;

  return (
    <main className="hb-anim-deal hb-cfg" style={page}>
      <header style={header}>
        <h1 style={title}>{gameName}</h1>
        <p style={subtitle}>Set it up here - the TV follows along.</p>
      </header>

      {error ? <div role="alert" style={errorBanner}>{error}</div> : null}

      <div style={body}>
        {fields.map((field) => {
          const open = visible.has(field.key);
          const stagger = open ? Math.min(shownIndex++, ROW_STAGGER_CAP) : 0;
          const kind = configControlKind(field);
          const value = values[field.key] ?? field.default;
          return (
            <section
              key={field.key}
              className="hb-cfg-row"
              data-open={open}
              aria-hidden={!open}
              // inert keeps a collapsed row's controls out of the tab order and away from taps.
              {...(open ? {} : { inert: "" })}
            >
              <div className="hb-cfg-clip">
                <div className="hb-cfg-body hb-anim-deal" data-inline={kind === "stepper" || undefined} style={{ "--i": stagger } as CSSProperties}>
                  <span className="hb-cfg-label" id={`cfg-${field.key}`}>{field.label}</span>
                  {kind === "stepper" ? (
                    <Stepper field={field} value={value} onSet={onSet} />
                  ) : kind === "segmented" ? (
                    <Segmented field={field} value={value} onSet={onSet} />
                  ) : kind === "select" ? (
                    <Select field={field} value={value} onSet={onSet} />
                  ) : (
                    <TextControl field={field} value={value} onSet={onSet} />
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <div style={footer}>
        <NeutralButton height={56} label="Back" onClick={onCancel} fullWidth={false} />
        <div style={{ flex: 1 }}>
          <GlowButton colorHex={colorHex(1)} height={56} label={starting ? "Starting…" : "Start"} pending={starting} onClick={onConfirm} />
        </div>
      </div>
    </main>
  );
}

type ControlProps = { field: SettingsField; value: string; onSet: (field: string, value: string) => void };

function Stepper({ field, value, onSet }: ControlProps) {
  const down = stepValue(field, value, -1);
  const up = stepValue(field, value, 1);
  const label = stepperOptions(field).find((o) => o.value === value)?.label ?? value;
  const step = (next: string | null) => {
    if (next === null) return;
    vibrate(8);
    onSet(field.key, next);
  };
  return (
    <div className="hb-cfg-step" role="group" aria-labelledby={`cfg-${field.key}`}>
      <button type="button" aria-label={`Less ${field.label}`} disabled={down === null} onClick={() => step(down)}>
        <Minus size={20} weight="bold" />
      </button>
      {/* Keyed on the value so each step replays the one-shot pulse instead of only the first. */}
      <output key={value} className="hb-anim-pulse" aria-live="polite">{label}</output>
      <button type="button" aria-label={`More ${field.label}`} disabled={up === null} onClick={() => step(up)}>
        <Plus size={20} weight="bold" />
      </button>
    </div>
  );
}

function Segmented({ field, value, onSet }: ControlProps) {
  const options = field.options ?? [];
  const selected = options.findIndex((o) => o.value === value);
  return (
    <div
      className="hb-cfg-seg"
      role="radiogroup"
      aria-labelledby={`cfg-${field.key}`}
      style={{ "--n": options.length, "--k": Math.max(0, selected) } as CSSProperties}
    >
      <span className="hb-cfg-seg-thumb" data-shown={selected >= 0} aria-hidden />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => {
            if (o.value === value) return;
            vibrate(8);
            onSet(field.key, o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Select({ field, value, onSet }: ControlProps) {
  return (
    <div className="hb-cfg-select">
      <select aria-labelledby={`cfg-${field.key}`} value={value} onChange={(e) => {
          vibrate(8);
          onSet(field.key, e.currentTarget.value);
        }}>
        {(field.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <CaretDown size={18} weight="bold" />
    </div>
  );
}

/** Typing runs off a local draft: echoing every keystroke back through the relay would reset the
 * input to the last value the room confirmed, eating letters typed faster than the round trip.
 * The room's value only takes over while the field is not being edited. */
function TextControl({ field, value, onSet }: ControlProps) {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(value);
  }, [value]);
  const isUrl = field.placeholder?.startsWith("http") ?? false;
  return (
    <input
      className="hb-cfg-input"
      aria-labelledby={`cfg-${field.key}`}
      value={draft}
      placeholder={field.placeholder}
      inputMode={isUrl ? "url" : undefined}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      onFocus={() => (editing.current = true)}
      onBlur={() => (editing.current = false)}
      onChange={(e) => {
        setDraft(e.currentTarget.value);
        onSet(field.key, e.currentTarget.value);
      }}
    />
  );
}

// Inline styles cannot express :active, :hover, ::placeholder or the reduced-motion swap, hence a
// scoped sheet. Motion: frequent taps 100-180ms, the row reveal 280ms, all ease-out.
const CONFIG_REMOTE_CSS = `
.hb-cfg ::selection { background: rgba(228,179,60,.35); }
.hb-cfg-row {
  display: grid; grid-template-rows: 1fr; opacity: 1;
  transition: grid-template-rows 280ms cubic-bezier(0.22,1,0.36,1), opacity 200ms ease;
}
.hb-cfg-row[data-open="false"] { grid-template-rows: 0fr; opacity: 0; }
.hb-cfg-clip { min-height: 0; overflow: hidden; }
.hb-cfg-body {
  display: flex; flex-direction: column; gap: 12px;
  padding: 16px 20px; border-bottom: 1px solid var(--divider);
}
.hb-cfg-body[data-inline] { flex-direction: row; align-items: center; justify-content: space-between; gap: 16px; }
.hb-cfg-label { font: 600 15px var(--font-ui); color: rgba(242,234,217,.86); }

.hb-cfg-step, .hb-cfg-seg, .hb-cfg-select select, .hb-cfg-input {
  border-radius: 12px; background: rgba(242,234,217,.05); border: 1px solid var(--divider-heavy);
}
.hb-cfg-step { flex: none; display: flex; align-items: center; padding: 3px; }
.hb-cfg-step button {
  width: 46px; height: 46px; border: none; border-radius: 9px; background: transparent;
  color: var(--text-primary); display: flex; align-items: center; justify-content: center; cursor: pointer;
  transition: transform 100ms ease-out, background-color 150ms ease, opacity 150ms ease;
}
.hb-cfg-step button:active:not(:disabled) { transform: scale(.92); background: rgba(242,234,217,.1); }
.hb-cfg-step button:disabled { opacity: .28; cursor: default; }
.hb-cfg-step output {
  min-width: 64px; text-align: center; font: 400 20px var(--font-display);
  font-variant-numeric: tabular-nums; color: var(--text-primary);
}

.hb-cfg-seg { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 3px; }
.hb-cfg-seg-thumb {
  position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc((100% - 6px) / var(--n));
  border-radius: 9px; background: linear-gradient(180deg, var(--kraft-light), var(--kraft-dark));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.4), 0 2px 6px rgba(0,0,0,.35);
  transform: translateX(calc(100% * var(--k)));
  transition: transform 240ms cubic-bezier(0.22,1,0.36,1), opacity 150ms ease;
}
.hb-cfg-seg-thumb[data-shown="false"] { opacity: 0; }
.hb-cfg-seg button {
  position: relative; min-height: 46px; padding: 0 6px; border: none; border-radius: 9px;
  background: transparent; font: 600 14px var(--font-ui); line-height: 1.2; color: var(--text-secondary);
  cursor: pointer; transition: color 180ms ease, background-color 150ms ease;
}
.hb-cfg-seg button[aria-checked="true"] { color: var(--kraft-ink); cursor: default; }
.hb-cfg-seg button[aria-checked="false"]:active { background: rgba(242,234,217,.07); }

.hb-cfg-select { position: relative; }
.hb-cfg-select select, .hb-cfg-input {
  width: 100%; height: 52px; padding: 0 14px; color: var(--text-primary); font: 600 16px var(--font-ui);
  transition: border-color 150ms ease, background-color 150ms ease;
}
.hb-cfg-select select { appearance: none; -webkit-appearance: none; padding-right: 44px; cursor: pointer; }
.hb-cfg-select select:active { background: rgba(242,234,217,.09); }
.hb-cfg-select option { background: var(--surface-1); color: var(--text-primary); }
.hb-cfg-select svg {
  position: absolute; right: 15px; top: 50%; transform: translateY(-50%);
  pointer-events: none; color: var(--text-muted);
}
.hb-cfg-input { font-weight: 500; caret-color: var(--accent); }
.hb-cfg-input::placeholder { color: var(--text-muted); }
.hb-cfg-select select:focus, .hb-cfg-input:focus { border-color: rgba(228,179,60,.6); }

@media (hover: hover) {
  .hb-cfg-step button:hover:not(:disabled) { background: rgba(242,234,217,.07); }
  .hb-cfg-seg button[aria-checked="false"]:hover { color: var(--text-primary); }
  .hb-cfg-select select:hover, .hb-cfg-input:hover { border-color: rgba(242,234,217,.3); }
}
@media (prefers-reduced-motion: reduce) {
  .hb-cfg-row { transition: opacity 200ms ease; }
  .hb-cfg-seg-thumb { transition: opacity 150ms ease; }
}
`;

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-0)", color: "var(--text-primary)" };
const header: CSSProperties = { flex: "none", padding: "18px 20px 14px", borderBottom: "1px solid var(--divider)" };
const title: CSSProperties = { margin: 0, font: "400 24px var(--font-display)", lineHeight: 1.1, letterSpacing: "-0.01em" };
const subtitle: CSSProperties = { margin: "4px 0 0", font: "500 13px var(--font-ui)", color: "var(--text-muted)" };
const errorBanner: CSSProperties = {
  margin: "12px 16px 0", padding: "10px 12px", borderRadius: "var(--radius-md)",
  background: "rgba(255,61,154,.12)", border: "1px solid var(--player-magenta)",
  color: "var(--player-magenta)", font: "500 13px var(--font-ui)",
};
const body: CSSProperties = { flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" };
const footer: CSSProperties = { flex: "none", padding: "16px 16px max(16px, env(safe-area-inset-bottom))", borderTop: "1px solid var(--divider)", display: "flex", gap: 8 };
const waiting: CSSProperties = { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 8, padding: 24, textAlign: "center" };
const waitingTitle: CSSProperties = { font: "600 18px var(--font-ui)" };
const waitingSub: CSSProperties = { font: "500 13px var(--font-ui)", color: "var(--text-muted)" };
