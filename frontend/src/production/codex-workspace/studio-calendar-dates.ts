/** Local noon avoids daylight-saving gaps while navigating whole calendar days. */
export function localCalendarDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
}

export function calendarDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function addCalendarDays(date: Date, offset: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 12);
}

export function moveCalendarMonth(date: Date, offset: number): Date {
  const finalDay = new Date(date.getFullYear(), date.getMonth() + offset + 1, 0, 12).getDate();
  return new Date(date.getFullYear(), date.getMonth() + offset, Math.min(date.getDate(), finalDay), 12);
}

export function startCalendarWeek(date: Date): Date {
  return addCalendarDays(date, -((date.getDay() + 6) % 7));
}

export function parseCalendarDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  return calendarDayKey(date) === value ? date : null;
}
