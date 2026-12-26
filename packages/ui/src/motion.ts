import { useEffect, useRef, useState } from "react";

/** navigator.vibrate is phone-only (desktop browsers and iOS Safari lack it), so the feature
 * check doubles as the platform check without a separate device sniff. */
export function vibrate(pattern: number | number[]): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Injects a <style> once per document, keyed by id, so remounts (StrictMode, reconnects) never
 * duplicate the tag. */
export function useInjectedStyles(id: string, css: string): void {
  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = css;
    document.head.appendChild(style);
  }, [id, css]);
}

/** Live `prefers-reduced-motion`, for a component that has to re-render when it flips. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** False while the tab is hidden, so a loop that only decorates can stop spending frames. */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/** Flips true `delayMs` after `key` changes, so a beat can wait for the one before it to land. */
export function useSettled(key: unknown, delayMs: number): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const id = setTimeout(() => setSettled(true), delayMs);
    return () => clearTimeout(id);
  }, [key, delayMs]);
  return settled;
}

/** Mount state for a node that has to fade out instead of vanishing. `mounted` stays true for
 *  `exitMs` after `open` turns false, so the exit transition can run on a node still in the DOM;
 *  `shown` is what the transition keys on. With `enter`, a node opened after the first render
 *  mounts hidden and flips to shown one frame later, so its enter transition has a start value;
 *  without it (an overlay that must cover from its very first frame) it mounts already shown. */
export function usePresence(open: boolean, exitMs: number, enter = true): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open && !enter);
  useEffect(() => {
    if (open) {
      setMounted(true);
      if (!enter) {
        setShown(true);
        return;
      }
      const raf = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const id = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(id);
  }, [open, exitMs, enter]);
  return { mounted, shown };
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Counts from the number on screen now to `to` over `durationMs`: from 0 on mount, and from the
 *  old total when `to` changes, so a score that grows is never shown dropping to 0 first. Reduced
 *  motion jumps straight to `to`, so the number is never wrong, just never animated. */
export function useCountUp(to: number, durationMs: number): number {
  const reduced = usePrefersReducedMotion();
  const [n, setN] = useState(0);
  const shown = useRef(0);
  useEffect(() => {
    const set = (v: number) => {
      shown.current = v;
      setN(v);
    };
    if (reduced) {
      set(to);
      return;
    }
    const from = shown.current;
    const startedAt = Date.now();
    let raf = 0;
    const tick = () => {
      const t = Math.min(1, (Date.now() - startedAt) / Math.max(1, durationMs));
      set(Math.round(from + (to - from) * easeOut(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, durationMs, reduced]);
  return n;
}
