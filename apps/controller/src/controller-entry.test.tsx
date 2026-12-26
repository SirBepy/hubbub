// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
// Lives here, not in apps/web, because apps/web has no testing-library (same as qr-scan.test.tsx).
import { saveIdentity } from "./identity";
import { ControllerEntry } from "../../web/src/controller-entry";

// The live controller opens a real room connection; the stub only reports which code it was
// handed. apps/web imports it as @hubbub/controller, whose main is ./App.
vi.mock("./App", () => ({
  App: ({ initialCode, initialIdentity }: { initialCode?: string; initialIdentity?: { name: string } }) => (
    <div data-testid="live" data-identity={initialIdentity?.name ?? ""}>{initialCode}</div>
  ),
}));
vi.mock("../../web/src/welcome", () => ({
  WelcomeScreen: ({ onContinue }: { onContinue: () => void }) => <button onClick={onContinue}>Continue</button>,
}));
vi.mock("./settings", () => ({
  Settings: ({ onSave }: { onSave: (id: unknown) => void }) => (
    <button onClick={() => onSave({ name: "Mira", avatarId: "bear", colorId: 0 })}>Save identity</button>
  ),
}));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("ControllerEntry with a room code in the URL", () => {
  it("joins the URL's room straight away for a returning player, skipping the join screen", () => {
    saveIdentity({ name: "Mira", avatarId: "bear", colorId: 0 });
    render(<ControllerEntry roomCode="k7qx" onHostInstead={() => undefined} />);
    expect(screen.getByTestId("live").textContent).toBe("K7QX");
    expect(screen.queryByPlaceholderText("CODE")).toBeNull();
  });

  it("joins the URL's room right after a first-run player saves their identity", () => {
    render(<ControllerEntry roomCode="K7QX" onHostInstead={() => undefined} />);
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Save identity"));
    expect(screen.getByTestId("live").textContent).toBe("K7QX");
  });

  it("shows the join screen when the URL has no usable code", () => {
    saveIdentity({ name: "Mira", avatarId: "bear", colorId: 0 });
    render(<ControllerEntry roomCode="not-a-code" onHostInstead={() => undefined} />);
    expect(screen.queryByTestId("live")).toBeNull();
    expect(screen.getByPlaceholderText("CODE")).toBeTruthy();
  });
});

describe("ControllerEntry with storage the browser blocks", () => {
  afterEach(() => vi.restoreAllMocks());

  it("hands the identity it just collected to the live controller, which cannot re-read it", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
    render(<ControllerEntry roomCode="K7QX" onHostInstead={() => undefined} />);
    fireEvent.click(screen.getByText("Continue"));
    fireEvent.click(screen.getByText("Save identity"));
    expect(screen.getByTestId("live").getAttribute("data-identity")).toBe("Mira");
  });
});
