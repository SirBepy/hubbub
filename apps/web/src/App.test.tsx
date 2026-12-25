// @vitest-environment jsdom
//
// The TV never needs the phone's code and a phone never needs the TV's: each role tree must load
// on demand. vi.mock factories run when their module is first imported, so a factory that never
// ran is a module that was never loaded.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ screen: 0, controller: 0 }));

vi.mock("@hubbub/screen", () => {
  loaded.screen++;
  return { App: () => <div data-role="screen" /> };
});
vi.mock("./controller-entry", () => {
  loaded.controller++;
  return { ControllerEntry: () => <div data-role="controller" /> };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false }));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("web role split", () => {
  it("loads only the screen tree on a TV, and only once it renders", async () => {
    const { App } = await import("./App");
    expect(loaded).toEqual({ screen: 0, controller: 0 });

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<App />));
    await vi.waitFor(() => expect(host.querySelector("[data-role=screen]")).not.toBeNull());

    expect(loaded).toEqual({ screen: 1, controller: 0 });
    await act(async () => root.unmount());
  });
});
