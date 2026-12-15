import assert from "node:assert/strict";
import test from "node:test";
import { addCalendarDays, calendarDayKey, moveCalendarMonth, parseCalendarDay, startCalendarWeek } from "../frontend/src/production/codex-workspace/studio-calendar-dates.ts";

test("calendar navigation preserves local days through DST and clamps month endings", () => {
  const previousTimeZone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const spring = parseCalendarDay("2026-03-07");
    const springNext = addCalendarDays(spring, 1);
    assert.equal(calendarDayKey(springNext), "2026-03-08");
    assert.equal(springNext.getHours(), 12);
    assert.equal(springNext.getTime() - spring.getTime(), 23 * 60 * 60_000);

    const fall = parseCalendarDay("2026-10-31");
    const fallNext = addCalendarDays(fall, 1);
    assert.equal(calendarDayKey(fallNext), "2026-11-01");
    assert.equal(fallNext.getHours(), 12);
    assert.equal(fallNext.getTime() - fall.getTime(), 25 * 60 * 60_000);
    assert.equal(calendarDayKey(startCalendarWeek(fallNext)), "2026-10-26");
    assert.equal(calendarDayKey(addCalendarDays(fallNext, 7)), "2026-11-08");

    assert.equal(calendarDayKey(moveCalendarMonth(parseCalendarDay("2028-01-31"), 1)), "2028-02-29");
    assert.equal(calendarDayKey(moveCalendarMonth(parseCalendarDay("2026-01-31"), 1)), "2026-02-28");
    assert.equal(calendarDayKey(moveCalendarMonth(parseCalendarDay("2026-01-31"), -1)), "2025-12-31");
    assert.equal(calendarDayKey(startCalendarWeek(parseCalendarDay("2027-01-01"))), "2026-12-28");
    assert.equal(parseCalendarDay("2026-02-30"), null);
    assert.equal(parseCalendarDay("2026-13-01"), null);
    assert.equal(parseCalendarDay("2026-01-01T00:00:00Z"), null);
    assert.equal(parseCalendarDay(""), null);
  } finally {
    if (previousTimeZone == null) delete process.env.TZ;
    else process.env.TZ = previousTimeZone;
  }
});
