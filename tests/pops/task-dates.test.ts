// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addDays, dateSchema, datesInOrder, dbDay, dayString, monthBounds, ownerDay } from "@/lib/pops/task-dates";
describe("POps task dates", () => {
  it("validates actual calendar dates and date order", () => {
    expect(dateSchema.safeParse("2027-02-29").success).toBe(false);
    expect(datesInOrder("2027-07-01", "2027-07-31")).toBe(true);
    expect(datesInOrder("2027-08-01", "2027-07-31")).toBe(false);
    expect(datesInOrder(null, "2027-07-31")).toBe(true);
  });
  it("preserves calendar dates and handles month boundaries", () => {
    expect(dayString(dbDay("2027-07-01"))).toBe("2027-07-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(monthBounds("2027-07")).toMatchObject({ first: "2027-07-01", last: "2027-07-31", previous: "2027-06", next: "2027-08", offset: 3 });
  });
  it("uses the owner's local day across midnight UTC", () => {
    expect(ownerDay(new Date("2027-07-01T02:00:00Z"))).toBe("2027-06-30");
    expect(ownerDay(new Date("2027-07-01T08:00:00Z"))).toBe("2027-07-01");
  });
});
