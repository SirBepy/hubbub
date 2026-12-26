import { describe, expect, it } from "vitest";
import { winLineGeometry } from "./win-line.js";

const LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];
const ANGLES = [0, 0, 0, 90, 90, 90, 45, 135];
const centre = (i: number) => ({ x: ((i % 3) + 0.5) * (100 / 3), y: (Math.floor(i / 3) + 0.5) * (100 / 3) });

describe("winLineGeometry", () => {
  it.each(LINES.map((line, n) => [line, ANGLES[n]] as const))("line %j runs at %i degrees through all three cell centres", (line, angle) => {
    const g = winLineGeometry(line);
    expect(g.angle).toBeCloseTo(angle, 6);
    const rad = (g.angle * Math.PI) / 180;
    for (const cell of line) {
      const c = centre(cell);
      const dx = c.x - g.left;
      const dy = c.y - g.top;
      // Along-bar projection must fall inside the bar, perpendicular offset must be zero.
      const along = dx * Math.cos(rad) + dy * Math.sin(rad);
      const across = -dx * Math.sin(rad) + dy * Math.cos(rad);
      expect(across).toBeCloseTo(0, 6);
      expect(along).toBeGreaterThan(0);
      expect(along).toBeLessThan(g.width);
    }
  });

  it("is longer than the centre-to-centre span so it overshoots both ends", () => {
    expect(winLineGeometry([0, 1, 2]).width).toBeGreaterThan(200 / 3);
    expect(winLineGeometry([0, 4, 8]).width).toBeGreaterThan((200 / 3) * Math.SQRT2);
  });
});
