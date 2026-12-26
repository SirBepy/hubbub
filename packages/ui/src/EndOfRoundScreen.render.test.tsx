// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@hubbub/sdk/sfx", () => ({ sfx: { play: vi.fn() } }));

import { EndOfRoundScreen, type EndOfRoundStandingRow } from "./EndOfRoundScreen";
import { GameLoadingScreen } from "./GameLoadingScreen";
import { MiniIdentity } from "./MiniIdentity";

afterEach(cleanup);

const row = (position: number, name: string, score: string): EndOfRoundStandingRow => ({
  position,
  name,
  avatarId: "bear",
  score,
});

const renderPodium = () =>
  render(
    <EndOfRoundScreen
      gameName="G"
      roundLabel="R1"
      roomCode="ABCD"
      playerCount={3}
      winner={{ name: "Ann", avatarId: "bear", rankLabel: "1", rankSuffix: "ST" }}
      standings={[row(1, "Ann", "30"), row(2, "Bo", "20"), row(3, "Cy", "10")]}
      showActions={false}
    />,
  );

describe("EndOfRoundScreen podium", () => {
  it("grows each tier on its medallion's delay, 3rd then 2nd then 1st", () => {
    const { container } = renderPodium();
    const tiers = screen.getAllByTestId("podium-tier") as HTMLElement[];
    const delayOf = (name: string) =>
      (tiers.find((t) => t.parentElement?.textContent?.includes(name))!.querySelector(".hb-eor-tier") as HTMLElement).style.animationDelay;
    expect(delayOf("Cy")).toBe("0ms");
    expect(delayOf("Bo")).toBe("350ms");
    expect(delayOf("Ann")).toBe("700ms");
    expect(tiers.every((t) => t.querySelector(".hb-eor-tier") !== null)).toBe(true);
    // Only the empty block scales; the rank and score sit beside it, so they are never squashed.
    expect(tiers.every((t) => t.querySelector(".hb-eor-tier")!.textContent === "")).toBe(true);
    expect(document.getElementById("hb-eor-podium")?.textContent).toContain("scaleY(0)");
    // The winner's medallion shares its tier's delay and uses the heavier pop.
    const winPop = container.querySelector(".hb-eor-win-pop") as HTMLElement;
    expect(winPop.style.animationDelay).toBe("700ms");
  });

  it("deals each name in just after its column starts", () => {
    renderPodium();
    expect((screen.getByText("Cy") as HTMLElement).style.animationDelay).toBe("120ms");
    expect((screen.getByText("Ann", { selector: "div" }) as HTMLElement).style.animationDelay).toBe("820ms");
  });

  it("gives the winner one glow: a radial layer and no box-shadow ring", () => {
    const { container } = renderPodium();
    const winPop = container.querySelector(".hb-eor-win-pop") as HTMLElement;
    expect(winPop.innerHTML).toContain("radial-gradient");
    expect(winPop.innerHTML).not.toContain("box-shadow");
  });

  it("settles the winner with the stronger pulse", () => {
    const { container } = renderPodium();
    expect(container.querySelector(".hb-eor-win-pulse")).not.toBeNull();
    expect(document.getElementById("hb-eor-podium")?.textContent).toContain("scale(1.07)");
  });

  it("leaves a scoreless tier with the rank as its only flex item, so it stays centred", () => {
    render(
      <EndOfRoundScreen
        gameName="G"
        roundLabel="R1"
        roomCode="ABCD"
        playerCount={2}
        winner={{ name: "Ann", avatarId: "bear", rankLabel: "1", rankSuffix: "ST" }}
        standings={[row(1, "Ann", "")]}
        showActions={false}
      />,
    );
    const tier = screen.getAllByTestId("podium-tier")[0] as HTMLElement;
    expect(tier.querySelectorAll(".hb-eor-tier-label")).toHaveLength(1);
  });

  it("renders podium scores with tabular digits", () => {
    renderPodium();
    const tier = screen.getAllByTestId("podium-tier")[0] as HTMLElement;
    const score = tier.querySelector(".hb-eor-tier-label:last-child > span") as HTMLElement;
    expect(score.style.fontVariantNumeric).toBe("tabular-nums");
  });
});

describe("GameLoadingScreen", () => {
  it("breathes the key art with a transform-only loop that stands still under reduced motion", () => {
    const { container } = render(<GameLoadingScreen gameName="G" />);
    expect(container.querySelector(".hb-loading-breathe")).not.toBeNull();
    const css = document.getElementById("hb-loading-breathe")?.textContent ?? "";
    expect(css).toContain("scale(1.02)");
    expect(css).toContain("prefers-reduced-motion");
  });
});

describe("MiniIdentity", () => {
  it("fades the disconnected opacity instead of snapping", () => {
    const { container } = render(<MiniIdentity player={null} mark="X" roleColor="#fff" emphasized={false} />);
    expect((container.firstChild as HTMLElement).style.transition).toContain("opacity 200ms");
  });
});
