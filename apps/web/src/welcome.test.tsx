// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WelcomeScreen } from "./welcome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function setup(onContinue = () => {}): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<WelcomeScreen onContinue={onContinue} />));
  return host;
}

describe("web WelcomeScreen", () => {
  // Hubbub has no sign-in yet (pc-0049): a Google button that only repeats the guest one misleads
  // a Play reviewer and contradicts the no-account listing. Whoever adds real Google sign-in adds
  // its test here with it, and this one is then rewritten, not loosened.
  it("offers only the guest way in, and nothing that names Google", () => {
    const host = setup();
    const buttons = [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Continue as guest"]);
    expect(host.textContent).not.toMatch(/google/i);
    expect(host.querySelector("svg path[fill='#4285F4']")).toBeNull();
  });

  it("continues when the guest button is pressed", () => {
    const onContinue = vi.fn();
    const host = setup(onContinue);
    act(() => host.querySelector("button")!.click());
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
