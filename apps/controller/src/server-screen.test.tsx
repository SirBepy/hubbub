// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ServerScreen } from "./server-screen";
import { CLOUD } from "./server-address";

afterEach(cleanup);

function setup(current = CLOUD) {
  const onSave = vi.fn();
  const onBack = vi.fn();
  render(<ServerScreen current={current} onSave={onSave} onBack={onBack} />);
  return { onSave, onBack };
}

describe("ServerScreen", () => {
  it("starts on the saved server and saves the cloud with nothing typed", () => {
    const { onSave } = setup();
    expect(screen.getByRole("radio", { name: /Hubbub cloud/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith(CLOUD);
  });

  it("opens the address field for a LAN host and saves a private address", () => {
    const { onSave } = setup();
    const reveal = document.querySelector(".hb-server-reveal")!;
    expect(reveal.getAttribute("data-open")).toBe("false");
    fireEvent.click(screen.getByRole("radio", { name: /host on this Wi-Fi/ }));
    expect(reveal.getAttribute("data-open")).toBe("true");
    fireEvent.change(screen.getByLabelText("Host address"), { target: { value: "http://192.168.1.20:7780" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({ kind: "lan", host: "192.168.1.20" });
  });

  it("refuses a public address instead of connecting to it in cleartext", () => {
    const { onSave } = setup();
    fireEvent.click(screen.getByRole("radio", { name: /host on this Wi-Fi/ }));
    fireEvent.change(screen.getByLabelText("Host address"), { target: { value: "8.8.8.8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").getAttribute("data-show")).toBe("true");
    // Typing again clears the complaint.
    fireEvent.change(screen.getByLabelText("Host address"), { target: { value: "192.168.1." } });
    expect(screen.getByRole("alert").getAttribute("data-show")).toBe("false");
  });

  it("prefills a saved LAN host and goes back without saving", () => {
    const { onSave, onBack } = setup({ kind: "lan", host: "10.0.0.7" });
    expect((screen.getByLabelText("Host address") as HTMLInputElement).value).toBe("10.0.0.7");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
