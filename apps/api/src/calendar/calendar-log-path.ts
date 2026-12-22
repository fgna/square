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

/** For log lines: also without the query, which carries file signatures and search terms (#154). */
export function logPath(path: string): string {
  return calendarSafePath(path).split('?')[0];
}
