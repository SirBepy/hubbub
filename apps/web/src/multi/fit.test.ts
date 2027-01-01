import { describe, expect, it } from "vitest";
import { fitGrid } from "./fit";

const phone = { cellW: 390, cellH: 844, extraH: 34, gap: 14 };

describe("fitGrid", () => {
  it("never scales a cell above its natural size", () => {
    expect(fitGrid({ areaW: 5000, areaH: 5000, count: 2, ...phone }).scale).toBe(1);
  });

  it("puts four phones in the layout that shows them largest", () => {
    // Wide and short: one row of four beats two rows of two.
    const wide = fitGrid({ areaW: 1700, areaH: 700, count: 4, ...phone });
    expect(wide.cols).toBe(4);
    // Narrow and tall: two columns.
    const tall = fitGrid({ areaW: 820, areaH: 1900, count: 4, ...phone });
    expect(tall.cols).toBe(2);
    expect(tall.rows).toBe(2);
  });

  it("fits every cell inside the area", () => {
    const area = { areaW: 880, areaH: 930 };
    for (let count = 1; count <= 8; count++) {
      const f = fitGrid({ ...area, count, ...phone });
      expect(f.cols * phone.cellW * f.scale + (f.cols - 1) * phone.gap).toBeLessThanOrEqual(area.areaW + 0.001);
      expect(f.rows * (phone.cellH * f.scale + phone.extraH) + (f.rows - 1) * phone.gap).toBeLessThanOrEqual(area.areaH + 0.001);
    }
  });

  it("returns a zero scale for an area with no room, never a negative one", () => {
    expect(fitGrid({ areaW: 0, areaH: 0, count: 3, ...phone }).scale).toBe(0);
  });
});
