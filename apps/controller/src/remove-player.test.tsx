// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RemovePlayerScreen } from "./remove-player";
import { MenuScreen } from "./menu";

const players = [
  { id: "p1", name: "Mira", colorId: 0, avatarId: "bear", connected: true },
  { id: "p2", name: "Bo", colorId: 1, avatarId: "fox", connected: true },
  { id: "p3", name: "Ann", colorId: 2, avatarId: "cat", connected: false },
];
const noop = () => {};

afterEach(cleanup);

describe("RemovePlayerScreen", () => {
  it("asks before removing, and removes only on the confirm", () => {
    const onRemove = vi.fn();
    render(<RemovePlayerScreen players={players} playerId="p1" onRemove={onRemove} onBack={noop} />);
    expect(screen.queryByText("Mira")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Bo/ }));
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Bo" }));
    expect(onRemove).toHaveBeenCalledWith("p2");
  });

  it("offers to remove someone whose phone already dropped", () => {
    const onRemove = vi.fn();
    render(<RemovePlayerScreen players={players} playerId="p1" onRemove={onRemove} onBack={noop} />);
    const row = screen.getByRole("button", { name: /Ann/ }) as HTMLButtonElement;
    expect(row.disabled).toBe(false);
    fireEvent.click(row);
    fireEvent.click(screen.getByRole("button", { name: "Remove Ann" }));
    expect(onRemove).toHaveBeenCalledWith("p3");
  });
});

describe("MenuScreen remove a player", () => {
  const renderMenu = (isHost: boolean, onRemovePlayer = vi.fn()) => {
    render(
      <MenuScreen
        me={players[0]}
        isHost={isHost}
        showDebugGames={false}
        onShowDebugGames={noop}
        onClose={noop}
        onShare={noop}
        onPassRemote={noop}
        onRemovePlayer={onRemovePlayer}
        onChangeAvatar={noop}
        onHowToPlay={noop}
        onAbout={noop}
        onLeave={noop}
      />,
    );
    return onRemovePlayer;
  };

  it("is offered to the host", () => {
    const open = renderMenu(true);
    fireEvent.click(screen.getByText("Remove a player"));
    expect(open).toHaveBeenCalled();
  });

  it("is not offered to a player who is not the host", () => {
    renderMenu(false);
    expect(screen.queryByText("Remove a player")).toBeNull();
  });
});
