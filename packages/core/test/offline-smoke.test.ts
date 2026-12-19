import { describe, expect, it } from "vitest";

import { summarizeFixtureValues } from "../src/testing/offline-smoke";

describe("summarizeFixtureValues", () => {
  it("counts and totals synthetic fixture values", () => {
    expect(summarizeFixtureValues([2, 3, 5])).toEqual({ count: 3, total: 10 });
  });

  it("returns a zero summary for an empty fixture", () => {
    expect(summarizeFixtureValues([])).toEqual({ count: 0, total: 0 });
  });
});
