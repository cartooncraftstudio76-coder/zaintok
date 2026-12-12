import { describe, expect, it } from "vitest";
import { PRICING_PLANS } from "../src/pricing";

describe("landing page pricing", () => {
  it("offers Free $0, Pro $9 and Business $29 with plan limits", () => {
    expect(PRICING_PLANS.map(p => [p.name, p.price])).toEqual([
      ["Free", 0],
      ["Pro", 9],
      ["Business", 29],
    ]);
    expect(PRICING_PLANS[0].features.join(" ")).toContain("1 website");
    expect(PRICING_PLANS[1].features.join(" ")).toContain("5 websites");
    expect(PRICING_PLANS[2].features.join(" ")).toContain("20 websites");
  });

});
