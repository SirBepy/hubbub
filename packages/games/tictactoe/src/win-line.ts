/** Where the win bar sits over the 3x3 grid, as percentages of the (square) grid side. */
export type WinLineGeometry = {
  /** Left edge of the bar's start, % of grid width. */
  left: number;
  /** Vertical centre of the bar's start, % of grid height. */
  top: number;
  /** Bar length, % of grid width. */
  width: number;
  /** Rotation about the start point, degrees (0 = row, 90 = column, 45 / 135 = diagonals). */
  angle: number;
};

/** How far the bar overshoots the outer cell centres, in cells, so it reads as a stroke through
 * the marks rather than stopping mid-letter. */
const OVERSHOOT_CELLS = 0.35;

const centre = (index: number) => ({ x: ((index % 3) + 0.5) * (100 / 3), y: (Math.floor(index / 3) + 0.5) * (100 / 3) });

/** View-only: bar placement for a winning line given as three cell indices in line order. */
export function winLineGeometry(line: readonly number[]): WinLineGeometry {
  const a = centre(line[0]);
  const b = centre(line[line.length - 1]);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const over = (OVERSHOOT_CELLS * 100) / 3;
  return {
    left: a.x - (dx / len) * over,
    top: a.y - (dy / len) * over,
    width: len + 2 * over,
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}
