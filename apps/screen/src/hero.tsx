import { useState, type CSSProperties } from "react";
import { randomSlogan } from "./slogans";

// Empty-room hero, swapped for Lobby the instant someone joins. Every fluid size is a bare vh
// value (equal to its 1080p px size at 1080p), so the hero scales with the rest of the TV to 4K.
export function Hero({ code, qr, error }: { code: string; qr: string; error?: string }) {
  const [slogan] = useState(randomSlogan);

  // The card holds the QR and the room code, neither of which exists on the first frame. It keeps
  // its layout slot but stays invisible until the code is real, then deals in, so the viewer never
  // sees an empty QR box or a placeholder code. An error reveals it at once so "Offline" is legible.
  // The QR is deliberately not part of this gate: if QR generation ever failed, the code must
  // still show.
  const ready = Boolean(error) || Boolean(code);

  return (
    <div style={{ position: "relative", flex: 1, minHeight: 0, display: "flex" }}>
      <div className="hb-anim-enter" style={{ ...heroGlow, animation: "hb-fade-in 600ms ease-out 1 both" }} />
      <div style={cluster}>
        <p className="hb-anim-deal" style={{ ...wordmark, "--i": 0 } as CSSProperties}>
          HUB<span style={{ color: "var(--accent)" }}>BUB</span>
        </p>
        <p className="hb-anim-deal" style={{ ...sloganStyle, "--i": 1 } as CSSProperties}>{slogan}</p>
        <div
          className={ready ? "hb-anim-deal" : undefined}
          style={{ ...kraftCard, "--i": 2, ...(ready ? null : { opacity: 0 }) } as CSSProperties}
          aria-hidden={ready ? undefined : true}
          data-measure="kraft-card"
          data-ready={ready}
        >
          <div style={qrBox}>
            {qr ? (
              <img
                className="hb-anim-enter"
                src={qr}
                alt="Join QR"
                style={{ ...qrImg, ...(ready ? { animation: "hb-fade-in 300ms ease-out 1 both" } : null) }}
              />
            ) : null}
          </div>
          <div className={ready ? "hb-anim-enter" : undefined} style={{ ...kraftText, ...(ready ? { animation: "hb-fade-in 300ms ease-out 1 both" } : null) }}>
            <p style={joinLabel}>{error ? "Can't connect" : "Join anytime"}</p>
            {/* A non-breaking space keeps the line height while hidden. Never a fake code: the capture
                driver scrapes this node and a lookalike would be mistaken for the real room. */}
            <p style={roomCode} data-measure="room-code">{error ? "Offline" : code || " "}</p>
            <p style={joinHint}>{error ?? "Scan or type the code"}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

const heroGlow: CSSProperties = {
  position: "absolute", width: "78vh", height: "78vh", left: "50%", top: "50%",
  transform: "translate(-50%,-50%)", pointerEvents: "none", zIndex: 0, borderRadius: "50%",
  background: "radial-gradient(circle, color-mix(in srgb, var(--accent) 15%, transparent) 0%, color-mix(in srgb, var(--accent) 5%, transparent) 42%, transparent 70%)",
};

const cluster: CSSProperties = {
  position: "relative", zIndex: 1, margin: "auto", display: "flex", flexDirection: "column",
  alignItems: "center", gap: "4.63vh", padding: "0 5vw",
};

const wordmark: CSSProperties = {
  margin: 0, fontFamily: "var(--font-display)", fontSize: "12.04vh", lineHeight: 0.88,
  letterSpacing: "-0.02em", color: "#f7f1e2",
  textShadow: "0 2px 0 #6b5a37, 0 3px 0 rgba(0,0,0,.55), 0 10px 26px rgba(0,0,0,.5)",
};

const sloganStyle: CSSProperties = {
  margin: 0, fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "3.15vh",
  letterSpacing: "0.01em", color: "var(--text-secondary)", textAlign: "center",
};

const kraftCard: CSSProperties = {
  display: "flex", alignItems: "stretch", gap: "3.7vh",
  padding: "2.22vh 3.7vh", borderRadius: 20,
  background: "linear-gradient(180deg,var(--kraft-light),var(--kraft-mid) 55%,var(--kraft-dark))",
  boxShadow: "0 4px 0 #7d6242, 0 20px 40px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.45)",
};

const qrBox: CSSProperties = {
  flex: "none", width: "21.3vh", height: "21.3vh",
  background: "#f4efe2", borderRadius: 10, padding: 10,
};

const qrImg: CSSProperties = { display: "block", width: "100%", height: "100%" };

const kraftText: CSSProperties = { display: "flex", flexDirection: "column", justifyContent: "center", gap: "0.74vh" };

const joinLabel: CSSProperties = {
  margin: 0, fontFamily: "var(--font-ui)", fontWeight: 800, fontSize: "1.48vh",
  letterSpacing: "0.26em", textTransform: "uppercase", color: "var(--kraft-ink-mid)",
};

const roomCode: CSSProperties = {
  margin: 0, fontFamily: "var(--font-display)", fontSize: "17.96vh", lineHeight: 1,
  letterSpacing: "0.04em", color: "var(--kraft-ink)",
};

const joinHint: CSSProperties = {
  margin: 0, fontFamily: "var(--font-ui)", fontWeight: 600, fontSize: "1.67vh", color: "var(--kraft-ink-mid)",
};
