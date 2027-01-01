// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Spinner } from "./Spinner";

afterEach(cleanup);

const ring = (c: HTMLElement) => c.firstElementChild as HTMLElement;

describe("Spinner", () => {
  it("is decorative, carries the class reduced motion swaps for a pulse, and turns on the shared keyframes", () => {
    const { container } = render(<Spinner size={28} thickness={3} />);
    expect(ring(container).getAttribute("aria-hidden")).toBe("true");
    expect(ring(container).className).toBe("hb-anim-spin");
    expect(ring(container).style.animation).toContain("hb-spin 760ms linear infinite");
  });

  it("takes a px number or any CSS length, so a TV surface can size it with --u", () => {
    const px = render(<Spinner size={28} thickness={3} />).container;
    expect(ring(px).style.width).toBe("28px");
    expect(ring(px).style.borderWidth).toBe("3px");

    const tv = render(<Spinner size="calc(var(--u)*1.5)" thickness="calc(var(--u)*.18)" />).container;
    expect(ring(tv).style.width).toBe("calc(var(--u)*1.5)");
    expect(ring(tv).style.height).toBe("calc(var(--u)*1.5)");
    // Not asserted: the TV ring width. jsdom's CSS parser drops a border shorthand that holds a
    // var(), so only a real engine (the before/after screenshot compare) can see it.
  });

  it("rings in currentColor with a transparent gap unless told otherwise", () => {
    const { container } = render(<Spinner size="0.9em" thickness={2} />);
    expect(ring(container).style.borderColor).toContain("currentcolor");
    expect(ring(container).style.borderTopColor).toBe("transparent");

    const lit = render(<Spinner size={28} thickness={3} track="var(--divider-heavy)" head="var(--accent)" />).container;
    expect(ring(lit).style.borderTopColor).toBe("var(--accent)");
  });
});
