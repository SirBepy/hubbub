// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// A version no real package.json holds, so the assertion can only pass by reading the file.
vi.mock("../package.json", () => ({ version: "9.8.7", default: { version: "9.8.7" } }));

import { AboutScreen } from "./about";

afterEach(cleanup);

describe("AboutScreen", () => {
  it("shows the controller package's own version", () => {
    render(<AboutScreen onBack={() => {}} />);
    expect(screen.getByText("Version 9.8.7")).toBeTruthy();
  });
});
