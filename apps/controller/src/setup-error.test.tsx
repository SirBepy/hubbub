// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { SetupErrorBanner } from "./setup-error";

afterEach(cleanup);

describe("SetupErrorBanner", () => {
  it("shows nothing without a message", () => {
    render(<SetupErrorBanner />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps its text on screen through the exit instead of popping, then unmounts", async () => {
    const why = "Besties needs at least 3 players; 2 are here.";
    const { rerender } = render(<SetupErrorBanner message={why} />);
    expect(screen.getByRole("alert").textContent).toBe(why);
    rerender(<SetupErrorBanner message="" />);
    expect(screen.getByRole("alert").textContent).toBe(why);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
