import { useEffect, useRef, useState, type CSSProperties } from "react";
import QRCode from "qrcode";
import { GlowButton, NeutralButton } from "@hubbub/ui";
import { BackHeader } from "./header";

/** navigator.clipboard exists only in a secure context, and local LAN mode is plain HTTP, so the
 * old execCommand route over a throwaway textarea is the fallback there. False when neither works. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Denied (no focus, a permissions policy): the fallback below can still succeed.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  // iOS Safari ignores select() on a readonly field; an explicit range is what it copies.
  area.setSelectionRange(0, text.length);
  try {
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

type CopyState = "idle" | "copied" | "selected";
const COPY_LABEL: Record<CopyState, string> = { idle: "Copy link", copied: "Copied!", selected: "Link selected" };

export function ShareScreen({ code, onBack }: { code: string; onBack: () => void }) {
  const [qr, setQr] = useState("");
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const urlRef = useRef<HTMLDivElement>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>();
  const url = `${location.origin}/?room=${code}`;

  useEffect(() => {
    // No QR is not fatal: the code and link stay on screen for typing by hand.
    QRCode.toDataURL(url).then(setQr, (err) => console.warn("Share QR failed to render", err));
  }, [url]);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  async function copyLink() {
    const ok = await copyText(url);
    if (!ok && urlRef.current) {
      // Last resort: select the link so the phone's own Copy menu can take it.
      window.getSelection()?.selectAllChildren(urlRef.current);
    }
    setCopyState(ok ? "copied" : "selected");
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopyState("idle"), 1500);
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join my Hubbub room", url });
      } catch {
        // User cancelled the native sheet - not an error.
      }
    } else {
      void copyLink();
    }
  }

  return (
    <main style={page}>
      <BackHeader title="Share the room" onBack={onBack} />
      <div style={body}>
        <div style={card}>
          <div style={qrBox}>{qr ? <img src={qr} alt="Join QR code" style={qrImg} /> : null}</div>
          <div style={codeText}>{code}</div>
          <div ref={urlRef} style={urlText}>{url}</div>
        </div>
      </div>
      <div style={footer}>
        <GlowButton height={56} label="Send to a friend" onClick={share} />
        <NeutralButton height={56} label={COPY_LABEL[copyState]} onClick={copyLink} />
      </div>
    </main>
  );
}

const page: CSSProperties = { display: "flex", flexDirection: "column", height: "100dvh", background: "var(--surface-0)", color: "var(--text-primary)" };
const body: CSSProperties = { flex: 1, minHeight: 0, padding: "14px 14px 0" };
const card: CSSProperties = {
  padding: 20,
  borderRadius: "var(--radius-lg)",
  textAlign: "center",
  background: "linear-gradient(180deg, var(--kraft-light), var(--kraft-mid) 55%, var(--kraft-dark))",
  color: "var(--kraft-ink)",
  boxShadow: "0 4px 0 #7d6242, inset 0 1px 0 rgba(255,255,255,.45)",
};
const qrBox: CSSProperties = { width: 196, height: 196, margin: "0 auto", background: "#F4EFE2", borderRadius: 8, padding: 8 };
const qrImg: CSSProperties = { display: "block", width: "100%", height: "100%" };
const codeText: CSSProperties = { marginTop: 14, font: "400 44px var(--font-display)", lineHeight: 1, letterSpacing: "0.1em" };
// user-select: all, so one tap on the link selects all of it for a manual copy.
const urlText: CSSProperties = { marginTop: 4, font: "700 14px var(--font-ui)", color: "var(--kraft-ink-mid)", userSelect: "all", overflowWrap: "anywhere" };
const footer: CSSProperties = { flex: "none", padding: "14px 14px 18px", display: "flex", flexDirection: "column", gap: 8 };
