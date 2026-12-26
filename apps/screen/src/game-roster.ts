import type { Player } from "@hubbub/protocol";

/** Who a game starts with: exactly the players the relay launched it with, which is its
 * connected set at setup() time. roomState lists every record, `connected: false` ones too, so
 * seating from it put phones that had left the lobby into the game as players nobody controls.
 * roomState still supplies the look (colour, avatar) that gameLaunch's `{id,name}` lacks. */
export function launchRoster(launchPlayers: { id: string; name: string }[], latest: Player[]): Player[] {
  const byId = new Map(latest.map((p) => [p.id, p]));
  return launchPlayers.map((p) => byId.get(p.id) ?? { ...p, colorId: 0, avatarId: "", connected: true });
}

/** The roster a running game should know about: everyone it already has, connected or not (a
 * dropped phone keeps its seat, the relay keeps its record for the reconnect), plus anyone
 * connected it has not seen yet. A lobby leaver therefore joins the game only once they are back. */
export function gameEligible(latest: Player[], inGame: ReadonlySet<string>): Player[] {
  return latest.filter((p) => p.connected || inGame.has(p.id));
}
