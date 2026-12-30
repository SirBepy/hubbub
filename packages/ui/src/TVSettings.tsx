import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Gear } from "@phosphor-icons/react/dist/csr/Gear";
import { SpeakerHigh } from "@phosphor-icons/react/dist/csr/SpeakerHigh";
import { SpeakerLow } from "@phosphor-icons/react/dist/csr/SpeakerLow";
import { SpeakerSlash } from "@phosphor-icons/react/dist/csr/SpeakerSlash";
import { sfx } from "@hubbub/sdk/sfx";

/** Where the volume lands when the user un-mutes from a slider they had dragged to zero. */
const RESTORED_VOLUME = 1;

/** A player the panel can offer to remove; ui stays ignorant of what removing does. */
export interface SettingsPlayer {
  id: string;
  name: string;
  /** Phone is not connected right now; still removable, shown faded. */
  away?: boolean;
}

/** An on/off row the host app adds to the panel; ui stays ignorant of what it controls. */
export interface SettingsToggle {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * Bottom-right settings button on every TV surface. Opens a compact panel: volume always, then
 * any `toggles` the app passes in.
 *
 * Sound unlock does not live here: TVStage installs a page-wide gesture listener that stays until
 * the AudioContext is actually running, so the first gesture that unlocks it can be a click or key
 * anywhere. The explicit `sfx.unlock()` calls below only make sure that using this panel counts as
 * a gesture too.
 */
export function TVSettings({
  toggles = [],
  players = [],
  onRemovePlayer,
}: { toggles?: SettingsToggle[]; players?: SettingsPlayer[]; onRemovePlayer?: (playerId: string) => void } = {}) {
  const [open, setOpen] = useState(false);
  const [, forceRender] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => sfx.subscribe(() => forceRender((n) => n + 1)), []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} style={root}>
      {open ? (
        <div id={panelId} role="dialog" aria-label="Settings" style={panel}>
          <h2 style={panelTitle}>Settings</h2>
          <VolumeRow />
          {toggles.map((t) => (
            <ToggleRow key={t.label} toggle={t} />
          ))}
          {onRemovePlayer && players.length > 0 ? <PlayersSection players={players} onRemove={onRemovePlayer} /> : null}
        </div>
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        className="hb-settings-btn"
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          void sfx.unlock();
          setOpen((o) => !o);
        }}
        style={{ ...gearButton, color: open ? "var(--text-secondary)" : "var(--text-muted)" }}
      >
        <Gear weight="bold" style={glyph(1.3)} />
      </button>
    </div>
  );
}

/** One labelled row of the panel: label above, its control below. */
function SettingsRow({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div style={row}>
      <label htmlFor={htmlFor} style={rowLabel}>
        {label}
      </label>
      {children}
    </div>
  );
}

function VolumeRow() {
  const inputId = useId();
  const muted = sfx.muted;
  const volume = sfx.volume;
  const percent = Math.round(volume * 100);
  // Dragging to zero is silent exactly like mute, so it gets the same icon without touching the
  // muted flag: the user's mute choice and their slider position stay independent.
  const silent = muted || volume === 0;
  const Icon = silent ? SpeakerSlash : volume < 0.5 ? SpeakerLow : SpeakerHigh;

  // A short existing voice at the new level, so the user hears what they set. Only on release:
  // firing it per drag step would be a machine-gun of pops.
  const blip = () => sfx.play("pop");

  return (
    <SettingsRow label="Volume" htmlFor={inputId}>
      <div style={volumeControl}>
        <button
          type="button"
          className="hb-settings-btn"
          aria-label={silent ? "Unmute" : "Mute"}
          aria-pressed={silent}
          onClick={() => {
            void sfx.unlock();
            if (silent) {
              if (volume === 0) sfx.setVolume(RESTORED_VOLUME);
              sfx.setMuted(false);
              blip();
            } else {
              sfx.setMuted(true);
            }
          }}
          style={{ ...speakerButton, color: silent ? "var(--text-muted)" : "var(--text-secondary)" }}
        >
          <Icon weight="bold" style={glyph(1.4)} />
        </button>
        <input
          id={inputId}
          type="range"
          min={0}
          max={100}
          step={1}
          value={percent}
          aria-valuetext={muted ? "Muted" : `${percent}%`}
          onPointerDown={() => void sfx.unlock()}
          onChange={(event) => {
            void sfx.unlock();
            const next = Number(event.currentTarget.value) / 100;
            // Moving the slider is a request to hear something: leaving it muted would make the
            // control look broken.
            if (sfx.muted && next > 0) sfx.setMuted(false);
            sfx.setVolume(next);
          }}
          onPointerUp={blip}
          onKeyUp={(event) => {
            if (SLIDER_KEYS.has(event.key)) blip();
          }}
          style={{ ...slider, opacity: muted ? 0.45 : 1 }}
        />
        <span style={readout}>{muted ? "Muted" : `${percent}%`}</span>
      </div>
    </SettingsRow>
  );
}

/** Label beside the control rather than above it: a switch is narrow, and a row reads as one line. */
function ToggleRow({ toggle }: { toggle: SettingsToggle }) {
  const inputId = useId();
  return (
    <div style={toggleRow}>
      <label htmlFor={inputId} style={rowLabel}>
        {toggle.label}
      </label>
      <input
        id={inputId}
        type="checkbox"
        role="switch"
        checked={toggle.checked}
        onChange={(event) => toggle.onChange(event.currentTarget.checked)}
        style={switchInput}
      />
    </div>
  );
}

/** One row per player with a Remove button that asks again in place before it acts: the TV is
 * driven by a mouse from across the room, and a kick is one stray click otherwise. */
function PlayersSection({ players, onRemove }: { players: SettingsPlayer[]; onRemove: (playerId: string) => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  // A confirm left open on someone who then left the list must not pop back open when they return.
  useEffect(() => {
    if (confirming && !players.some((p) => p.id === confirming)) setConfirming(null);
  }, [confirming, players]);
  return (
    <div style={row}>
      <span style={rowLabel}>Players</span>
      <ul style={playerList}>
        {players.map((p) => {
          const open = confirming === p.id;
          return (
            <li key={p.id} style={playerItem}>
              <div style={playerLine}>
                <span style={{ ...playerName, opacity: p.away ? 0.5 : 1 }}>{p.away ? `${p.name} (not here)` : p.name}</span>
                <button
                  type="button"
                  className="hb-settings-btn"
                  aria-expanded={open}
                  aria-label={`Remove ${p.name}`}
                  onClick={() => setConfirming(open ? null : p.id)}
                  style={{ ...smallButton, color: open ? "var(--text-muted)" : DANGER }}
                >
                  Remove
                </button>
              </div>
              <div style={{ ...reveal, gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }} aria-hidden={!open}>
                <div style={{ minHeight: 0, overflow: "hidden" }}>
                  <div style={confirmLine}>
                    <span style={confirmText}>Remove {p.name}? They can join again with the code.</span>
                    <button
                      type="button"
                      className="hb-settings-btn"
                      tabIndex={open ? 0 : -1}
                      aria-label={`Yes, remove ${p.name}`}
                      onClick={() => {
                        onRemove(p.id);
                        setConfirming(null);
                      }}
                      style={dangerButton}
                    >
                      Yes, remove
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

const root: CSSProperties = {
  position: "absolute",
  right: "calc(var(--u)*.8)",
  bottom: "calc(var(--u)*.8)",
  // Above apps/web's 9999 "Join instead" corner link, which sits directly over this button: an
  // open panel has to cover it, not share the corner with it.
  zIndex: 10000,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: "calc(var(--u)*.5)",
};

// Phosphor writes `size` into the svg's width/height ATTRIBUTES. Current Chrome, Firefox and
// WebKit parse calc(var()) there, but an engine that reads the attribute as a plain SVG length
// drops it and draws the svg at its default size, far past the button. CSS
// sizing works in every engine, so a --u-relative glyph is sized through style.
const glyph = (units: number): CSSProperties => ({ width: `calc(var(--u)*${units})`, height: `calc(var(--u)*${units})`, flex: "none" });

// Quiet by default: no fill, no border, muted ink. The 44px floor is the hit area, not the glyph.
const gearButton: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: 44,
  minHeight: 44,
  padding: 0,
  borderRadius: "var(--radius-pill)",
  border: "none",
  background: "transparent",
  cursor: "pointer",
};

// The negative margin pulls the glyph (not its 44px hit area) flush with the row label above.
const speakerButton: CSSProperties = { ...gearButton, flex: "none", marginLeft: "calc((var(--u)*1.4 - 44px) / 2)" };

const panel: CSSProperties = {
  width: "calc(var(--u)*19)",
  padding: "calc(var(--u)*.9) calc(var(--u)*1)",
  borderRadius: "var(--radius-lg)",
  border: "1px solid var(--divider-heavy)",
  // Near-opaque: the web app's corner link sits behind the open panel and must not ghost through.
  background: "rgba(20,14,6,.98)",
  color: "var(--text-primary)",
  fontFamily: "var(--font-ui)",
  display: "flex",
  flexDirection: "column",
  gap: "calc(var(--u)*.8)",
};

const panelTitle: CSSProperties = {
  margin: 0,
  fontSize: "calc(var(--u)*.72)",
  fontWeight: 700,
  letterSpacing: "0.22em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
};

const row: CSSProperties = { display: "flex", flexDirection: "column", gap: "calc(var(--u)*.2)" };

const rowLabel: CSSProperties = {
  fontSize: "calc(var(--u)*.86)",
  fontWeight: 600,
  color: "var(--text-secondary)",
};

const toggleRow: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "calc(var(--u)*.5)", minHeight: 44 };

// Native checkbox in the product accent, same reasoning as the range below: the platform owns
// focus, keyboard and the checked state.
const switchInput: CSSProperties = {
  flex: "none",
  width: "calc(var(--u)*1.1)",
  height: "calc(var(--u)*1.1)",
  minWidth: 22,
  minHeight: 22,
  margin: 0,
  accentColor: "var(--accent)",
  cursor: "pointer",
};

const volumeControl: CSSProperties = { display: "flex", alignItems: "center", gap: "calc(var(--u)*.3)" };

// Native range with the product accent: the platform draws the track, thumb and arrow-key
// behaviour, so there is no custom slider to keep accessible.
const slider: CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 28,
  margin: 0,
  accentColor: "var(--accent)",
  cursor: "pointer",
};

// The menu's danger red on the phone ("Leave the room"), not yet a design-system token.
const DANGER = "#E8657F";

const playerList: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", maxHeight: "calc(var(--u)*12)", overflowY: "auto" };
const playerItem: CSSProperties = { borderTop: "1px solid var(--divider)" };
const playerLine: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "calc(var(--u)*.5)", minHeight: 44 };
const playerName: CSSProperties = {
  minWidth: 0,
  fontSize: "calc(var(--u)*.82)",
  fontWeight: 600,
  color: "var(--text-primary)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const smallButton: CSSProperties = {
  flex: "none",
  minHeight: 44,
  padding: "0 calc(var(--u)*.4)",
  border: "none",
  background: "transparent",
  fontFamily: "var(--font-ui)",
  fontSize: "calc(var(--u)*.72)",
  fontWeight: 700,
  cursor: "pointer",
  transition: "color 150ms ease",
};
const reveal: CSSProperties = { display: "grid", transition: "grid-template-rows 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease" };
const confirmLine: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "calc(var(--u)*.5)", paddingBottom: "calc(var(--u)*.3)" };
const confirmText: CSSProperties = { fontSize: "calc(var(--u)*.68)", color: "var(--text-secondary)" };
const dangerButton: CSSProperties = {
  ...smallButton,
  minHeight: 36,
  padding: "0 calc(var(--u)*.55)",
  borderRadius: "var(--radius-pill)",
  background: DANGER,
  color: "#1a0d10",
};

const readout: CSSProperties = {
  flex: "none",
  minWidth: "calc(var(--u)*2.6)",
  textAlign: "right",
  fontSize: "calc(var(--u)*.82)",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
  color: "var(--text-secondary)",
};
