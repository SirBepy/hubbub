// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GlowButton, NeutralButton } from "./GlowButton";

afterEach(cleanup);

const button = (label: string) => screen.getByText(label).closest("button") as HTMLButtonElement;

describe.each([
  ["GlowButton", GlowButton],
  ["NeutralButton", NeutralButton],
] as const)("%s pressed state", (_name, Button) => {
  it("shrinks on pointerdown and springs back when the pointer slides off before release", () => {
    render(<Button label="Go" />);
    fireEvent.pointerDown(button("Go"));
    expect(button("Go").style.transform).toBe("scale(.96)");
    // The release lands outside the button, so its own pointerup never fires.
    fireEvent.pointerLeave(button("Go"));
    expect(button("Go").style.transform).toBe("none");
  });

  it("drops the pressed look when the button turns disabled mid-press", () => {
    const { rerender } = render(<Button label="Go" />);
    fireEvent.pointerDown(button("Go"));
    rerender(<Button label="Go" disabled />);
    rerender(<Button label="Go" />);
    expect(button("Go").style.transform).toBe("none");
  });
});

describe("pending and focus ring", () => {
  it("shows a spinner, marks aria-busy and blocks clicks while pending", () => {
    render(<GlowButton label="Go" pending />);
    const b = button("Go");
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.disabled).toBe(true);
    expect(b.querySelector(".hb-anim-spin")).not.toBeNull();
  });

  it("has no spinner or aria-busy when idle", () => {
    render(<GlowButton label="Go" />);
    expect(button("Go").getAttribute("aria-busy")).toBeNull();
    expect(button("Go").querySelector(".hb-anim-spin")).toBeNull();
  });

  it("injects the focus-visible ring sheet and tags both buttons with its class", () => {
    render(
      <>
        <GlowButton label="A" />
        <NeutralButton label="B" />
      </>,
    );
    expect(document.getElementById("hb-button-focus")?.textContent).toContain(":focus-visible");
    expect(button("A").className).toBe("hb-btn");
    expect(button("B").className).toBe("hb-btn");
  });

  it("renders the enabled label near-white and the disabled one tinted", () => {
    const { rerender } = render(<GlowButton label="Go" colorHex="#2ab" />);
    expect(button("Go").style.color).toBe("var(--text-primary)");
    rerender(<GlowButton label="Go" colorHex="#2ab" disabled />);
    expect(button("Go").style.color).not.toBe("var(--text-primary)");
  });
});
