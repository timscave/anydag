import { describe, expect, it } from "vitest";

import { PLACES, awayOf, awayValue, type PlaceId } from "@/ui/places";

/**
 * The sidebar's three places and the preference that puts one away (#674). The stored value is a
 * comma list a person may hand-edit, so what is read has to be what the app knows and no more.
 */
describe("the places in the sidebar", () => {
  it("holds the three places in the order the app draws them", () => {
    expect(PLACES.map((p) => p.id)).toEqual(["home", "tasks", "calendar"]);
    expect(PLACES.map((p) => p.label)).toEqual(["Home", "Tasks", "Calendar"]);
  });

  it("reads only the names it knows, in the list's order", () => {
    expect([...awayOf(null)]).toEqual([]);
    expect([...awayOf("")]).toEqual([]);
    expect([...awayOf("calendar,tasks")]).toEqual(["tasks", "calendar"]);
    /* `graph` is a place an older version had (#1258). */
    expect([...awayOf("tasks,graph,calendar")]).toEqual(["tasks", "calendar"]);
    expect([...awayOf("graph")]).toEqual([]);
    expect([...awayOf("tasks,tasks")]).toEqual(["tasks"]);
  });

  it("stores what is away, or nothing when nothing is", () => {
    expect(awayValue(new Set<PlaceId>())).toBeNull();
    expect(awayValue(new Set<PlaceId>(["calendar", "tasks"]))).toBe("tasks,calendar");
    expect(awayValue(awayOf("calendar"))).toBe("calendar");
  });
});
