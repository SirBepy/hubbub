// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JoinScreen } from "./join";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const vibrate = vi.fn();
Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true });

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vibrate.mockReset();
});

function setup(): HTMLInputElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<JoinScreen identity={{ name: "Mira", avatarId: "bear" } as never} onEditIdentity={() => {}} onJoin={() => {}} onHostInstead={() => {}} />);
  });
  return host.querySelector("input[placeholder=CODE]") as HTMLInputElement;
}

// React tracks the value itself, so a plain `.value =` would not register as a change.
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("web JoinScreen code input", () => {
  it("asks for capitals without autocorrect", () => {
    const input = setup();
    expect(input.getAttribute("autocapitalize")).toBe("characters");
    expect(input.getAttribute("autocorrect")).toBe("off");
  });

  it("vibrates once when the last code character lands, not before", () => {
    const input = setup();
    type(input, "ABC");
    expect(vibrate).not.toHaveBeenCalled();
    type(input, "ABCD");
    expect(vibrate).toHaveBeenCalledWith(10);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("injects a visible focus style for the code field", () => {
    setup();
    expect(document.getElementById("hb-join-code-styles")?.textContent).toContain(".hb-join-code:focus");
  });
});
