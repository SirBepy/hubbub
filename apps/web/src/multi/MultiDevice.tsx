import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { GAME_LOGICS } from "@hubbub/games-manifest";
import { CODE_ALPHABET, ROOM_CODE_LENGTH } from "@hubbub/protocol";
import { deviceKey } from "../device-storage";
import { startGameOnHost } from "./drive";
import { fitGrid } from "./fit";

// The TV is laid out for a 16:9 screen and a phone for a 390 x 844 viewport; each iframe keeps that
// natural size and is scaled down by a CSS transform, so the apps see the viewport they expect.
const TV = { w: 1280, h: 720 };
const PHONE = { w: 390, h: 844 };
const CAPTION_H = 34;
const GAP = 14;
export const MIN_PHONES = 2;
export const MAX_PHONES = 8;
const ENTER_MS = 240;
const EXIT_MS = 200;

const NAMES = ["Ana", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal"];
const AVATARS = ["🦊", "🐼", "🐱", "🐙", "🐸", "🦁", "🐧", "🐢"];

/** Slot 0-7 is a phone's stable identity: the same name, avatar and storage every time it returns. */
const identityFor = (slot: number) => ({ name: NAMES[slot], colorId: slot % 6, avatarId: AVATARS[slot] });
const deviceFor = (slot: number) => `p${slot + 1}`;

const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

interface Phone {
  slot: number;
  /** True for the one frame after mounting, so the enter transition has a start value. */
  opening: boolean;
  leaving: boolean;
}

const games = Object.entries(GAME_LOGICS)
  .filter(([, logic]) => !logic.meta.debug)
  .map(([id, logic]) => ({ id, name: logic.meta.name as string }));

/** Seeds a phone's saved identity so it opens straight into the room instead of the welcome flow. */
function seedIdentity(slot: number) {
  try {
    localStorage.setItem(deviceKey(deviceFor(slot), "hubbub:identity"), JSON.stringify(identityFor(slot)));
  } catch {
    // Storage blocked: the phone then shows its own identity screen, which still works.
  }
}

const seeded = new Set<string>();

/** The phone's URL. Seeding must land before the iframe loads, so it happens while the src is
 * computed, once per slot and room: a name the phone changed later is never overwritten by a
 * re-render. React keeps the same src on re-render and does not reload the frame. */
function phoneSrc(slot: number, code: string): string {
  const key = `${slot}:${code}`;
  if (!seeded.has(key)) {
    seeded.add(key);
    seedIdentity(slot);
  }
  return `/?room=${code}&device=${deviceFor(slot)}`;
}

function lowestFreeSlot(phones: Phone[]): number {
  const used = new Set(phones.map((p) => p.slot));
  for (let s = 0; s < MAX_PHONES; s++) if (!used.has(s)) return s;
  return -1;
}

/** Remembers each keyed child's box and, when the set of keys changes, slides the survivors from
 * the old box to the new one, so a phone leaving or arriving never makes its neighbours jump. */
function useSlide(container: RefObject<HTMLElement>, keys: string) {
  const boxes = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const next = new Map<string, DOMRect>();
    for (const el of root.querySelectorAll<HTMLElement>("[data-slide-key]")) {
      const key = el.dataset.slideKey!;
      const box = el.getBoundingClientRect();
      next.set(key, box);
      const was = boxes.current.get(key);
      if (!was || (was.left === box.left && was.top === box.top)) continue;
      el.style.transition = "none";
      el.style.transform = `translate(${was.left - box.left}px, ${was.top - box.top}px)`;
      el.getBoundingClientRect(); // commit the start position before the transition is switched on
      el.style.transition = "";
      el.style.transform = "";
    }
    boxes.current = next;
  }, [container, keys]);
}

function useSize(ref: RefObject<HTMLElement>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export function MultiDevice() {
  const [phones, setPhones] = useState<Phone[]>(() =>
    Array.from({ length: MIN_PHONES }, (_, slot) => ({ slot, opening: false, leaving: false })),
  );
  const [gameId, setGameId] = useState(games[0]?.id ?? "");
  const [code, setCode] = useState<string | null>(null);
  const [roomNo, setRoomNo] = useState(0);
  const [status, setStatus] = useState<{ tone: "idle" | "busy" | "bad"; text: string }>({ tone: "idle", text: "" });
  const tvFrame = useRef<HTMLIFrameElement>(null);
  const phoneFrames = useRef(new Map<number, HTMLIFrameElement>());

  const live = phones.filter((p) => !p.leaving);

  // The TV shows the room code once its relay connection is up; phones join by reading it here.
  useEffect(() => {
    setCode(null);
    const id = setInterval(() => {
      const text = tvFrame.current?.contentDocument?.querySelector('[data-measure="room-code"]')?.textContent?.trim() ?? "";
      if (CODE_RE.test(text)) {
        setCode(text);
        clearInterval(id);
      }
    }, 250);
    return () => clearInterval(id);
  }, [roomNo]);

  const addPhone = useCallback(() => {
    setPhones((cur) => {
      const slot = lowestFreeSlot(cur);
      if (cur.filter((p) => !p.leaving).length >= MAX_PHONES || slot < 0) return cur;
      return [...cur, { slot, opening: true, leaving: false }];
    });
    requestAnimationFrame(() => requestAnimationFrame(() => setPhones((cur) => cur.map((p) => (p.opening ? { ...p, opening: false } : p)))));
  }, []);

  const removePhone = useCallback((slot: number) => {
    setPhones((cur) => (cur.filter((p) => !p.leaving).length <= MIN_PHONES ? cur : cur.map((p) => (p.slot === slot ? { ...p, leaving: true } : p))));
    setTimeout(() => setPhones((cur) => cur.filter((p) => !(p.slot === slot && p.leaving))), EXIT_MS);
  }, []);

  const newRoom = useCallback(() => {
    // The old code goes in the same update, so no phone frame mounts against the dead room.
    setCode(null);
    setRoomNo((n) => n + 1);
    setStatus({ tone: "idle", text: "" });
  }, []);

  const startGame = useCallback(async () => {
    const game = games.find((g) => g.id === gameId);
    if (!game) return;
    setStatus({ tone: "busy", text: `Starting ${game.name}...` });
    try {
      const docs = () => [...phoneFrames.current.values()].map((f) => f.contentDocument).filter((d): d is Document => !!d);
      const { waitingOnStart } = await startGameOnHost(docs, game.name);
      setStatus({
        tone: "idle",
        text: waitingOnStart ? `${game.name} has settings: change them and press Start on the host phone.` : `${game.name} started.`,
      });
    } catch (e) {
      setStatus({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
    }
  }, [gameId]);

  // Layout: the TV and the phones each fit their own stage.
  const tvStage = useRef<HTMLDivElement>(null);
  const phoneStage = useRef<HTMLDivElement>(null);
  const phoneGrid = useRef<HTMLDivElement>(null);
  const tvSize = useSize(tvStage);
  const phoneSize = useSize(phoneStage);
  const tvScale = Math.max(0.05, Math.min(1, tvSize.w / TV.w, tvSize.h / TV.h));
  const fit = fitGrid({
    areaW: phoneSize.w,
    areaH: phoneSize.h,
    count: phones.length,
    cellW: PHONE.w,
    cellH: PHONE.h,
    extraH: CAPTION_H,
    gap: GAP,
  });
  const scale = Math.max(0.05, fit.scale);
  useSlide(phoneGrid, phones.map((p) => p.slot).join(","));

  return (
    <div className="md-page">
      <header className="md-bar">
        <h1 className="md-title">Multi-device</h1>

        <div className="md-group" role="group" aria-label="Room">
          <span className="md-label">Room</span>
          <output className={`md-code${code ? " is-ready" : ""}`} data-testid="md-code">
            {code ?? "····"}
          </output>
          <button type="button" className="md-btn" onClick={newRoom}>
            New room
          </button>
        </div>

        <div className="md-group" role="group" aria-label="Phone count">
          <span className="md-label">Phones</span>
          <button type="button" className="md-btn md-icon" aria-label="Remove a phone" disabled={live.length <= MIN_PHONES} onClick={() => removePhone(Math.max(...live.map((p) => p.slot)))}>
            −
          </button>
          <output className="md-count" data-testid="md-count">
            {live.length}
          </output>
          <button type="button" className="md-btn md-icon" aria-label="Add a phone" disabled={live.length >= MAX_PHONES} onClick={addPhone}>
            +
          </button>
        </div>

        <div className="md-group" role="group" aria-label="Game picker">
          <label className="md-label" htmlFor="md-game">
            Game
          </label>
          <select id="md-game" className="md-select" value={gameId} onChange={(e) => setGameId(e.target.value)}>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button type="button" className="md-btn md-primary" disabled={!code || status.tone === "busy"} onClick={() => void startGame()}>
            Start game
          </button>
        </div>

        <p className={`md-status is-${status.tone}`} role="status">
          {status.text}
        </p>
      </header>

      <main className="md-stage">
        {/* More phones claim more of the width: the TV keeps a steady share and the phones take a share
            per phone (up to five), so four phones are not left tiny beside a TV with empty space below. */}
        <section className="md-tv" aria-label="TV" style={{ flexGrow: 2.6 }}>
          <div className="md-caption">TV</div>
          <div className="md-tv-area" ref={tvStage}>
            <div className="md-tv-box" style={{ width: TV.w * tvScale, height: TV.h * tvScale }}>
              <iframe
                key={roomNo}
                ref={tvFrame}
                title="TV screen"
                className="md-frame"
                src="/?device=tv"
                style={{ width: TV.w, height: TV.h, transform: `scale(${tvScale})` }}
              />
            </div>
          </div>
        </section>

        <section className="md-phones" aria-label="Phones" ref={phoneStage} style={{ flexGrow: Math.min(phones.length, 5) }}>
          <div
            className="md-grid"
            ref={phoneGrid}
            style={{ gridTemplateColumns: `repeat(${fit.cols}, ${PHONE.w * scale}px)`, gap: GAP } as CSSProperties}
          >
            {phones.map((p) => {
              const device = deviceFor(p.slot);
              const who = identityFor(p.slot);
              return (
                <div
                  key={p.slot}
                  data-slide-key={p.slot}
                  className={`md-phone${p.opening ? " is-opening" : ""}${p.leaving ? " is-leaving" : ""}`}
                >
                  <div className="md-caption">
                    <span className="md-who">
                      <span aria-hidden="true">{who.avatarId}</span> {who.name}
                    </span>
                    <span className="md-device">{device}</span>
                    <button
                      type="button"
                      className="md-btn md-icon md-small"
                      aria-label={`Remove ${who.name}`}
                      disabled={live.length <= MIN_PHONES || p.leaving}
                      onClick={() => removePhone(p.slot)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="md-phone-box" style={{ width: PHONE.w * scale, height: PHONE.h * scale }}>
                    {code ? (
                      <iframe
                        key={`${code}:${roomNo}`}
                        ref={(el) => {
                          if (el) phoneFrames.current.set(p.slot, el);
                          else phoneFrames.current.delete(p.slot);
                        }}
                        title={`Phone ${who.name}`}
                        className="md-frame"
                        src={phoneSrc(p.slot, code)}
                        style={{ width: PHONE.w, height: PHONE.h, transform: `scale(${scale})` }}
                      />
                    ) : (
                      <p className="md-wait">Waiting for the room code</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
