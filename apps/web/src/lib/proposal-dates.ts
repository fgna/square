/** A proposed date: "start" or "start/end" (ISO 8601 interval, as stored by the API). */
export function splitProposedDate(value: string): { start: string; end?: string } {
  const [start, end] = value.split('/');
  return { start, end: end || undefined };
}

/** "Do., 5. Nov., 18:00–19:30" in the viewer's language. */
export function formatProposedDate(value: string, locale: string): string {
  const { start, end } = splitProposedDate(value);
  const tag = locale === 'de' ? 'de-DE' : 'en-US';
  const from = new Date(start).toLocaleDateString(tag, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (!end) return from;
  const to = new Date(end).toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' });
  return `${from}–${to}`;
}

/** Form row (datetime-local start, time-of-day end) to the stored value. */
export function joinProposedDate(start: string, endTime: string): string {
  if (!start) return '';
  return endTime ? `${start}/${start.slice(0, 10)}T${endTime}` : start;
}

/** The voting deadline picked as a day: the end of that day in the admin's time zone. */
export function endOfDayIso(day: string): string {
  return new Date(`${day}T23:59:59.999`).toISOString();
}

/** The stored deadline as the value of a date input, in the viewer's time zone. */
export function toDateInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "Sonntag, 27. Dezember" in the viewer's language. */
export function formatDeadline(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale === 'de' ? 'de-DE' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long' });
}
