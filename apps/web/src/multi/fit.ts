export interface Fit {
  cols: number;
  rows: number;
  /** Factor applied to a cell's natural size so the whole grid fits the area; never above 1. */
  scale: number;
}

/** The column count that lets `count` equal cells (`cellW` x `cellH` natural size, plus `extraH`
 * of unscaled caption under each) show at the largest scale inside `areaW` x `areaH`. */
export function fitGrid(o: {
  areaW: number;
  areaH: number;
  count: number;
  cellW: number;
  cellH: number;
  extraH: number;
  gap: number;
}): Fit {
  const count = Math.max(1, o.count);
  let best: Fit = { cols: 1, rows: count, scale: 0 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const byWidth = (o.areaW - (cols - 1) * o.gap) / (cols * o.cellW);
    const byHeight = (o.areaH - rows * o.extraH - (rows - 1) * o.gap) / (rows * o.cellH);
    const scale = Math.max(0, Math.min(1, byWidth, byHeight));
    if (scale > best.scale) best = { cols, rows, scale };
  }
  return best;
}
