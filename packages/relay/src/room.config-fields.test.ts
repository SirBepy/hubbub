import { describe, it, expect } from "vitest";
import type { GameSummary, ServerMessage } from "@hubbub/protocol";
import { Room } from "./room.js";
import type { GameCatalog, Outbound, RelaySettingsField } from "./types.js";

// The relay is the one place that validates a configSet, so it is also the one place a client may
// learn which settings exist: a phone's bundled copy (the Android app ships one that is frozen at
// build time) can be older than the game the room runs.

const SUMMARIES: GameSummary[] = [{ id: "g", name: "Game", minPlayers: 1 }];
const SCHEMA: RelaySettingsField[] = [
  { key: "board", label: "Bingo board", type: "choice", default: "off", options: [{ value: "off", label: "Off" }, { value: "on", label: "On" }] },
  { key: "writeTimer", label: "Time limit", type: "choice", default: "0", options: [{ value: "0", label: "None" }, { value: "30", label: "30s" }] },
  { key: "grid", label: "Board size", type: "choice", default: "3", options: [{ value: "3", label: "3x3" }], showIf: { field: "board", value: "on" } },
  { key: "note", label: "Note", type: "text", default: "", placeholder: "anything" },
];

const catalog = (): GameCatalog => ({ summaries: SUMMARIES, settingsSchema: () => SCHEMA, setup: async (_id, options) => options });
const tokens = () => {
  let n = 0;
  return { next: () => `tok${n++}` };
};
const join = (name: string) => ({ t: "joinRoom" as const, name, colorId: 0, avatarId: "🦊" });
const roomState = (out: Outbound[]) => {
  for (const o of out) {
    if (o.to === "all" && o.msg.t === "roomState") return o.msg as Extract<ServerMessage, { t: "roomState" }>;
  }
  throw new Error("no roomState broadcast");
};

async function configuringRoom() {
  const room = Room.create("ABCD", catalog(), tokens());
  await room.handleMessage("s", { t: "attachScreen" }, 0);
  await room.handleMessage("c1", join("Ann"), 0);
  await room.handleMessage("c1", { t: "lobbyFocus", index: 0 }, 0);
  return { room, started: await room.handleMessage("c1", { t: "configStart" }, 0) };
}

describe("config phase announces the game's settings schema", () => {
  it("configStart's roomState carries every field the relay will validate against, labels included", async () => {
    const { started } = await configuringRoom();
    expect(roomState(started).config?.fields).toEqual(SCHEMA);
  });

  it("every later roomState in the phase still carries them, so a phone that joins mid-config gets them too", async () => {
    const { room } = await configuringRoom();
    const out = await room.handleMessage("c1", { t: "configSet", field: "writeTimer", value: "30" }, 0);
    const config = roomState(out).config;
    expect(config?.values.writeTimer).toBe("30");
    expect(config?.fields).toEqual(SCHEMA);
  });

  it("the stored snapshot stays values-only: the schema is read from the catalog on each broadcast", async () => {
    const { room } = await configuringRoom();
    expect(room.snapshot().config).toEqual({ gameId: "g", values: { board: "off", writeTimer: "0", grid: "3", note: "" } });
  });
});
