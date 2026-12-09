/** Calendar subscription paths contain bearer credentials, never log them. */
export function calendarSafePath(path: string): string {
  const pathname = path.split('?')[0];
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { /* malformed URL */ }
  if (/\/calendar\/(?:all\/)?[^/]+\/feed\.ics\/?$/i.test(decoded)) {
    return '/api/calendar/[redacted]/feed.ics';
  }
  return path;
}
