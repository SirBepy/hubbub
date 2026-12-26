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
