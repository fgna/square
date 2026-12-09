/** Calendar subscription paths contain bearer credentials, never log them. */
export function calendarSafePath(path: string): string {
  return path.replace(/(\/calendar\/(?:all\/)?)[^/?]+\/feed\.ics(?:\?[^#]*)?/gi, '$1[redacted]/feed.ics');
}
