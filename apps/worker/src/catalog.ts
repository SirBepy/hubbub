import { gameSummaries } from "@hubbub/sdk";
import { getSettingsSchema } from "@hubbub/games-manifest/settings";
import { SANDBOX_GAME_LOGICS } from "@hubbub/games-manifest";
import { toCatalog } from "@hubbub/relay";

// The cloud runs every game in the sandbox origin's iframe, so a game with no built bundle to
// serve there would be listed and then fail to load. The local server keeps the full roster.
export const catalog = toCatalog(SANDBOX_GAME_LOGICS, gameSummaries(SANDBOX_GAME_LOGICS), getSettingsSchema);
