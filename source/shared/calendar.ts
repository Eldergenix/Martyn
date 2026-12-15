/** Local, account-scoped calendar shared by the desktop page and agent tools. */
export interface CalendarCollection { id: string; name: string; color: string }
/** Stable external identity; metadata only, never authorization to modify the source. */
export interface CalendarSource { provider: string; id: string; occurrenceStart?: string }
export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  notes: string;
  url: string;
  kind: 'event' | 'meeting' | 'reservation' | 'booking' | 'appointment' | 'reminder';
  timeZone: string;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  repeatUntil: string | null;
  alertMinutes: number | null;
  availability: 'busy' | 'free';
  attendees: string[];
  /** Event-zone YYYY-MM-DD dates excluded from a recurring series. */
  excludedDates?: string[];
  source?: CalendarSource;
  /** Server-owned attribution used to avoid self-triggered automation loops. */
  lastModifiedByAgentId?: string;
  updatedAt: string;
}
export type CalendarEventInput = Omit<CalendarEvent, 'id' | 'updatedAt' | 'lastModifiedByAgentId'>;
export interface CalendarSnapshot { calendars: CalendarCollection[]; events: CalendarEvent[] }
export type CalendarAction = 'snapshot' | 'importEvents' | 'createEvent' | 'updateEvent' | 'deleteEvent' | 'updateOccurrence' | 'deleteOccurrence' | 'createCalendar' | 'updateCalendar' | 'deleteCalendar';
export interface CalendarBridge { dispatch(action: CalendarAction, args?: Record<string, unknown>): Promise<CalendarSnapshot> }
export interface CalendarAgentContext { agentId: string; accountScope: string; toolCallId: string; turnId: string }
export const CALENDAR_CHANNEL = 'praxa:calendar';

/** Check the actual Gregorian day, rejecting normalized values such as February 30. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
export function calendarTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) || !isCalendarDate(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Calendar times require a valid ISO date with a timezone offset.');
  }
  return new Date(value).toISOString();
}
