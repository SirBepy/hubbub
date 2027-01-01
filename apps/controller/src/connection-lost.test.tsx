// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConnectionLost } from "./connection-lost";

afterEach(cleanup);

describe("ConnectionLost", () => {
  it("names the terminal state and waits for a press instead of retrying on its own", () => {
    const onRejoin = vi.fn();
    render(<ConnectionLost onRejoin={onRejoin} />);
    expect(screen.getByRole("alert").textContent).toContain("Connection lost");
    expect(onRejoin).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Rejoin" }));
    expect(onRejoin).toHaveBeenCalledOnce();
  });

  it("disables the button while a rejoin is in flight so a second press cannot stack a second dial", () => {
    const onRejoin = vi.fn();
    render(<ConnectionLost onRejoin={onRejoin} busy />);
    const button = screen.getByRole("button", { name: "Rejoining..." }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onRejoin).not.toHaveBeenCalled();
  });
});
