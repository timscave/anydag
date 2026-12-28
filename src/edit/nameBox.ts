/**
 * Where the box a name is typed into stands over the name.
 *
 * The box has a least size, so over a short word it is wider than the word. Which edge the extra room
 * goes past is the side the word is drawn from: a box that always kept its left edge put a centred
 * word's box off to the right, and the word moved as the person began to type (#1245).
 */

export type Side = "left" | "center" | "right";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room round the words, and the least box a name can be typed in, in board units. */
const PAD_X = 6;
const PAD_Y = 3;
const MIN_W = 96;
const MIN_H = 22;

/** The box for a name drawn in `name`, its words standing on `side` of it. */
export function nameBox(name: Rect, side: Side): Rect {
  const w = Math.max(MIN_W, name.w + PAD_X * 2);
  const h = Math.max(MIN_H, name.h + PAD_Y * 2);
  const spare = w - name.w;
  const before = side === "left" ? PAD_X : side === "right" ? spare - PAD_X : spare / 2;
  return { x: name.x - before, y: name.y - (h - name.h) / 2, w, h };
}
