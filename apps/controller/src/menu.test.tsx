// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MenuScreen } from "./menu";

const me = { id: "p1", name: "Mira", colorId: 0, avatarId: "bear", connected: true };
const noop = () => {};

function renderMenu(isHost: boolean, showDebugGames: boolean, onShowDebugGames = vi.fn()) {
  render(
    <MenuScreen
      me={me}
      isHost={isHost}
      showDebugGames={showDebugGames}
      onShowDebugGames={onShowDebugGames}
      onClose={noop}
      onShare={noop}
      onPassRemote={noop}
      onRemovePlayer={noop}
      onChangeAvatar={noop}
      onHowToPlay={noop}
      onAbout={noop}
      onLeave={noop}
    />,
  );
  return onShowDebugGames;
}

afterEach(cleanup);

describe("MenuScreen show debug games", () => {
  it("gives the host a switch showing the room's current value", () => {
    renderMenu(true, true);
    expect((screen.getByRole("switch", { name: /Show debug games/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("sends the flipped value when the host taps it", () => {
    const onShow = renderMenu(true, false);
    fireEvent.click(screen.getByRole("switch", { name: /Show debug games/ }));
    expect(onShow).toHaveBeenCalledWith(true);
  });

  it("is not offered to a player who is not the host", () => {
    renderMenu(false, false);
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
