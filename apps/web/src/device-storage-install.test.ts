// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const original = {
  localStorage: Object.getOwnPropertyDescriptor(window, "localStorage"),
  sessionStorage: Object.getOwnPropertyDescriptor(window, "sessionStorage"),
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  window.history.replaceState(null, "", "/");
  // installDeviceStorage redefines both on window; put jsdom's own back for the next test.
  for (const [name, descriptor] of Object.entries(original)) if (descriptor) Object.defineProperty(window, name, descriptor);
});

describe("device-storage-install", () => {
  it("leaves the real storage alone in a production build, whatever the URL says", async () => {
    vi.stubEnv("DEV", false);
    window.history.replaceState(null, "", "/?room=ABCD&device=p1");
    const real = window.localStorage;
    real.setItem("hubbub:identity", "Ann");
    await import("./device-storage-install");
    expect(window.localStorage).toBe(real);
    expect(window.localStorage.getItem("hubbub:identity")).toBe("Ann");
  });

  it("scopes storage to the device in dev, which the multi-device page relies on", async () => {
    vi.stubEnv("DEV", true);
    window.history.replaceState(null, "", "/?device=p1");
    const real = window.localStorage;
    real.setItem("hubbub:identity", "Ann");
    await import("./device-storage-install");
    expect(window.localStorage).not.toBe(real);
    expect(window.localStorage.getItem("hubbub:identity")).toBeNull();
  });
});
