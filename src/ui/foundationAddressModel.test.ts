import { describe, expect, it } from "vitest";
import { emptyFinds } from "../sim/excavation";
import type { FoundFoundation } from "../sim/types";
import { foundationAddress } from "./foundationAddressModel";

const site: FoundFoundation = { id: "f", ring: [[0, 0], [10, 0], [10, 10], [0, 10]], area: 100, digId: 1, at: 0 };
const point = (id: string, name: string, x: number, y: number) => ({ id, name, x, y, kind: "number" as const, digId: 1 });

describe("foundation addresses", () => {
  it("only exposes a dug site's own numbers, keeping suffixes and a separate street hint", () => {
    const finds = emptyFinds();
    finds.foundations.push(site);
    finds.streets.push({ id: "s", name: "Советская улица", kind: "street", lines: [[[-5, -2], [15, -2]]], digId: 1, at: 0 });
    finds.features.push(point("1", "12 с2", 2, 3), point("2", "12 с2", 2, 3), point("3", "2", 4, 5), point("4", "9", 11, 5));

    expect(foundationAddress(site, finds)).toEqual({ numbers: ["2", "12 с2"], street: "Советская улица" });
    expect(foundationAddress({ ...site, ghost: true }, finds)).toBeNull();
  });

  it("leaves an overlapping or shared-edge number unassigned", () => {
    const finds = emptyFinds();
    finds.foundations.push(site, { ...site, id: "other", ghost: true, ring: [[6, 0], [12, 0], [12, 5], [6, 5]] });
    finds.features.push(point("1", "12", 8, 2), point("2", "14", 6, 2));

    expect(foundationAddress(site, finds)).toBeNull();
  });

  it("shows a nearby mapped street even when there is no saved street or house number", () => {
    const finds = emptyFinds();
    finds.foundations.push(site);
    const nearby = [
      { name: "Дальняя улица", pts: [[-5, -101], [15, -101]] as [[number, number], [number, number]] },
      { name: "Ташкентская улица", pts: [[-5, -30], [15, -30]] as [[number, number], [number, number]] },
    ];

    expect(foundationAddress(site, finds, nearby)).toEqual({ numbers: [], street: "Ташкентская улица" });
    expect(foundationAddress(site, finds, nearby.slice(0, 1))).toBeNull();
  });
});
