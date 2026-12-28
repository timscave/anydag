import { describe, expect, it } from "vitest";

import { nameBox, type Side } from "@/edit/nameBox";

/** The box a name is typed into, over the name as it is drawn (#1245). */

const word = { x: 243, y: 100, w: 28, h: 16 };
const long = { x: 40, y: 100, w: 200, h: 40 };

describe("the box over a short name", () => {
  it("stands on a centred name's own centre", () => {
    const b = nameBox(word, "center");
    expect(b.w).toBe(96);
    expect(b.x + b.w / 2).toBe(word.x + word.w / 2);
  });

  it("keeps the edge the words are drawn from, and grows past the other", () => {
    expect(nameBox(word, "left").x).toBe(word.x - 6);
    const right = nameBox(word, "right");
    expect(right.x + right.w).toBe(word.x + word.w + 6);
  });

  it("shares the height it adds above and below", () => {
    const b = nameBox({ ...word, h: 10 }, "left");
    expect(b.h).toBe(22);
    expect(b.y + b.h / 2).toBe(word.y + 5);
  });
});

it("a name wider than the least box is covered with the same room all round, whichever side it is on", () => {
  for (const side of ["left", "center", "right"] satisfies Side[])
    expect(nameBox(long, side)).toEqual({ x: 34, y: 97, w: 212, h: 46 });
});
