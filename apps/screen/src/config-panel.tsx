import { useEffect, useRef, type CSSProperties } from "react";
import { visibleSettingsFields, type SettingsField } from "@hubbub/sdk";
import { sfx } from "@hubbub/sdk/sfx";
import { hostLabelFontScale } from "@hubbub/ui";

// Rows past this one share the last stagger step, so the summary finishes dealing inside ~250ms.
const ROW_STAGGER_CAP = 4;

// Platform-owned pre-game config summary (mode "configuring"). No dedicated mockup exists for
// this screen - derived from the lobby's kraft-chit top bar, not a separately approved design.
// Read-only and cursor-free: every control lives on the host's phone (controller/config-remote.tsx),
// so the TV only states what the room is about to play.
export function ConfigPanel({
  code,
  hostLabel,
  hostName,
  gameName,
  fields,
  values,
  setupError,
}: {
  code: string;
  hostLabel: string;
  /** The host player's display name; empty falls back to "the host". */
  hostName: string;
  gameName: string;
  /** The game's whole schema. A field whose showIf is unmet collapses rather than unmounting, so
   * it opens and closes with a transition instead of jolting the lines below it. */
  fields: SettingsField[];
  values: Record<string, string>;
  setupError?: string;
}) {
  // Read-time diff against the last committed values (the ref is only written in the effect
  // below, after render), the same pattern lobby.tsx uses to tell a genuine change apart from
  // the panel's own first paint - a fresh mount must never tick for every field at once.
  const prevValuesRef = useRef<Record<string, string> | null>(null);
  // Fields the host has changed since mount. Their value carries the landing class from then on:
  // the `key={value}` remount replays it on each change, while a class that merely stays put
  // never restarts it, so an unrelated re-render (a player joining) cannot re-land every line.
  const landedRef = useRef(new Set<string>());
  let changed = false;
  if (prevValuesRef.current) {
    for (const f of fields) {
      if (prevValuesRef.current[f.key] !== values[f.key]) {
        changed = true;
        landedRef.current.add(f.key);
      }
    }
  }

  useEffect(() => {
    if (changed) sfx.play("tick", { gain: 0.5 });
    prevValuesRef.current = values;
  }, [values]);

  const visible = new Set(visibleSettingsFields(fields, values).map((f) => f.key));
  const host = hostName || "the host";
  let shownIndex = 0;

  return (
    <div className="hb-anim-deal" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", color: "var(--text-primary)" }}>
      <div
        style={{
          flex: "none", display: "flex", alignItems: "center", justifyContent: "space-between",
          gap: "calc(var(--u)*1.2)", padding: "calc(var(--u)*.5) calc(var(--u)*1.4)", minWidth: 0,
          background: "linear-gradient(180deg,#241d15,#161109)", borderBottom: "calc(var(--u)*.12) solid var(--accent)",
        }}
      >
        <div style={{ fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*1.3)", lineHeight: 0.9, letterSpacing: "-0.02em", color: "#f7f1e2" }}>
          HUB<span style={{ color: "var(--accent)" }}>BUB</span>
        </div>
        <div
          style={{
            flex: "none", textAlign: "center", padding: "calc(var(--u)*.2) calc(var(--u)*.7) calc(var(--u)*.32)",
            borderRadius: "calc(var(--u)*.28)", background: "linear-gradient(180deg,var(--kraft-light),var(--kraft-dark))",
            boxShadow: "0 2px 0 #7d6242, inset 0 1px 0 rgba(255,255,255,.4)",
          }}
        >
          <div style={{ fontFamily: "var(--font-display)", fontSize: "calc(var(--u)*1.3)", lineHeight: 1, letterSpacing: "0.08em", color: "var(--kraft-ink)" }}>
            {code || "…"}
          </div>
          <div
            style={{
              fontSize: `calc(var(--u)*.56*${hostLabelFontScale(hostLabel)})`, fontWeight: 700, letterSpacing: "0.1em", color: "var(--kraft-ink-mid)",
              maxWidth: "calc(var(--u)*7.4)", whiteSpace: "nowrap", overflow: "hidden",
            }}
          >
            {hostLabel}
          </div>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "calc(var(--u)*2)" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "calc(var(--u)*.5)", textAlign: "center" }}>
          <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 400, fontSize: "calc(var(--u)*2.8)", lineHeight: 1, letterSpacing: "-0.02em", color: "#f7f1e2" }}>
            {gameName}
          </h1>
          <span style={{ fontSize: "calc(var(--u)*.95)", fontWeight: 500, color: "var(--text-secondary)" }}>
            {hostName ? `${hostName} is picking the settings` : "The host is picking the settings"}
          </span>
        </div>

        <dl style={sheet}>
          {fields.map((f) => {
            const open = visible.has(f.key);
            const stagger = open ? Math.min(shownIndex++, ROW_STAGGER_CAP) : 0;
            const value = values[f.key] ?? f.default;
            const display = f.type === "choice" ? f.options?.find((o) => o.value === value)?.label ?? value : value;
            return (
              <div
                key={f.key}
                aria-hidden={!open}
                style={{
                  display: "grid", gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0,
                  transition: "grid-template-rows 280ms cubic-bezier(0.22,1,0.36,1), opacity 200ms cubic-bezier(0.16,1,0.3,1)",
                }}
              >
                <div style={{ minHeight: 0, overflow: "hidden" }}>
                  <div className="hb-anim-deal" style={{ ...row, "--i": stagger } as CSSProperties}>
                    <dt style={label}>{f.label}</dt>
                    <dd key={value} className={landedRef.current.has(f.key) ? "hb-anim-land" : undefined} style={display ? valueStyle : unsetStyle}>
                      {display || "Not set"}
                    </dd>
                  </div>
                </div>
              </div>
            );
          })}
        </dl>

        {setupError ? (
          <div
            role="alert"
            style={{
              width: "calc(var(--u)*34)", maxWidth: "90%", display: "flex", flexDirection: "column",
              alignItems: "center", gap: "calc(var(--u)*.35)", textAlign: "center",
              padding: "calc(var(--u)*.9) calc(var(--u)*1.1)", borderRadius: "calc(var(--u)*.35)",
              background: "rgba(190,60,50,.14)", border: "1px solid rgba(226,110,96,.5)",
            }}
          >
            <span style={{ fontSize: "calc(var(--u)*.72)", letterSpacing: "0.3em", fontWeight: 700, color: "#e26e60", textTransform: "uppercase" }}>
              Can't start
            </span>
            {/* The game authors this string; the platform only carries it. Sized to the summary
                lines above so it is readable from three metres on an uncalibrated TV. */}
            <span style={{ fontSize: "calc(var(--u)*.95)", fontWeight: 600, lineHeight: 1.3 }}>{setupError}</span>
            <span style={{ fontSize: "calc(var(--u)*.75)", color: "var(--text-secondary)" }}>Fix it and press Start again, or go back to pick another game</span>
          </div>
        ) : (
          <span style={{ fontSize: "calc(var(--u)*.8)", color: "var(--text-muted)" }}>Press Start on {host}'s phone to begin</span>
        )}
      </div>
    </div>
  );
}

const sheet: CSSProperties = {
  width: "calc(var(--u)*34)", maxWidth: "90%", margin: 0,
  borderTop: "1px solid var(--divider)",
};
const row: CSSProperties = {
  display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "calc(var(--u)*2)",
  padding: "calc(var(--u)*.75) calc(var(--u)*.2)", borderBottom: "1px solid var(--divider)",
};
const label: CSSProperties = { flex: "none", fontSize: "calc(var(--u)*.95)", fontWeight: 600, color: "var(--text-secondary)" };
const valueStyle: CSSProperties = {
  margin: 0, minWidth: 0, fontSize: "calc(var(--u)*1.3)", fontWeight: 700, color: "var(--text-primary)",
  fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
};
const unsetStyle: CSSProperties = { ...valueStyle, fontWeight: 500, color: "var(--text-muted)" };
