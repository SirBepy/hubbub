import type { Player } from "@hubbub/protocol";

// Hand-built public states, not imported from the game repos: the harness has to load the game's
// built bundle inside the sandbox frame (the path that ships), and the state only has to be one
// the bundle's controller renders. Each is the screen a room got stuck on (2026-12-27).

const NAMES = ["Bepy", "Mira", "Ivo", "Lana", "Tea", "Marko", "Ana", "Luka", "Petra", "Dino", "Sara", "Niko", "Eva", "Toni"];
const AVATARS = ["gi:bear-head", "gi:camel-head"];

export const PLAYERS: Player[] = NAMES.map((name, i) => ({
  id: `p${i + 1}`,
  name,
  colorId: i % 6,
  avatarId: AVATARS[i % AVATARS.length]!,
  connected: true,
}));

export interface Scenario {
  gameId: string;
  state: unknown;
}

/** Split Opinions mid-answering: a long question over all eight answers, the list that showed
 * only its top four on a phone. */
function splitOpinionsAnswering(now: number): Scenario {
  const ids = PLAYERS.map((p) => p.id);
  const half = Math.ceil(ids.length / 2);
  return {
    gameId: "split-opinions",
    state: {
      phase: "answering",
      options: { rounds: 3, teamCount: 2, category: "all", gamemode: "all", points: "round" },
      teams: [
        { id: "t0", colorId: 0, playerIds: ids.slice(0, half) },
        { id: "t1", colorId: 1, playerIds: ids.slice(half) },
      ],
      activeTeamIndex: -1,
      activePlayerIndexByTeam: [-1, -1],
      round: 1,
      gamemodeKey: "top_3",
      question: {
        id: "e2e-q1",
        category: "Everyday Life",
        question: "Which of these would you most want to skip forever if you could?",
        answers: [
          "Doing the laundry",
          "Washing the dishes",
          "Commuting to work",
          "Waiting in queues",
          "Small talk with strangers",
          "Grocery shopping",
          "Making the bed",
          "Taking out the rubbish",
        ],
      },
      reroll: {},
      teamsPhaseEndsAt: null,
      answeringEndsAt: now + 10 * 60_000,
      guessedAnswerIndexes: [],
      takenBy: {},
      activePlayerId: null,
      turnEndsAt: null,
      lastGuess: null,
      guessSeq: 0,
      idleTurns: 0,
      teamsMatchedThisRound: [],
      missesOnTarget: 0,
      scores: { t0: 0, t1: 0 },
      revealEndsAt: null,
      podium: null,
      submittedIds: [],
      guessCandidateIds: [],
    },
  };
}

/** Music Guesser's end of tape for a full room: its result carries a 14-row scoreboard, which the
 * shell draws above the game and which squeezed the frame holding Rematch and Back to lobby. */
function musicGuesserFinal(now: number): Scenario {
  const scores = Object.fromEntries(PLAYERS.map((p, i) => [p.id, 1000 - i * 60]));
  return {
    gameId: "music-guesser",
    state: {
      phase: "final",
      options: { source: { kind: "category", categoryId: "0" }, roundMode: "title", roundCount: 5, clipLength: 10, clipStart: "start" },
      scores,
      rounds: [],
      entranceOrder: [0, 1, 2, 0, 1],
      round: {
        index: 4,
        mode: "title",
        choices: ["One", "Two", "Three", "Four"],
        clipLength: 10,
        clipStartOffsetSec: 0,
        roundStartedAt: now - 20_000,
        roundEndsAt: now - 10_000,
        revealEndsAt: null,
        guesses: {},
      },
    },
  };
}

export const SCENARIOS: Record<string, (now: number) => Scenario> = {
  "split-opinions-answering": splitOpinionsAnswering,
  "music-guesser-final": musicGuesserFinal,
};
