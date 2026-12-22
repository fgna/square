/**
 * A proposed date is "start" or, with an end time, the ISO 8601 interval
 * "start/end" (e.g. "2026-11-05T18:00/2026-11-05T19:30"). The string is also
 * the key members vote with, so older proposals without an end keep working.
 */
const POINT = String.raw`\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?`;
export const PROPOSED_DATE = new RegExp(`^${POINT}(/${POINT})?$`);

/** A moment in time: the time zone is required, the server's own must not matter. */
export const VOTING_END = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Problems with the dates of a proposal, empty when they are fine. */
export function proposedDateProblems(dates: string[]): string[] {
  const problems: string[] = [];
  if (new Set(dates).size !== dates.length) problems.push('Each date may be proposed only once');
  for (const d of dates) {
    if (!PROPOSED_DATE.test(d)) {
      problems.push(`Invalid date: ${d}`);
      continue;
    }
    const [start, end] = d.split('/');
    if (Number.isNaN(Date.parse(start)) || (end && Number.isNaN(Date.parse(end)))) problems.push(`Invalid date: ${d}`);
    else if (end && Date.parse(end) <= Date.parse(start)) problems.push(`The end must be after the start: ${d}`);
  }
  return problems;
}

/** Closed by an admin, or the deadline has passed. */
export function isVotingOver(
  proposal: { status: string; votingEndsAt?: Date | null },
  now = new Date(),
): boolean {
  return proposal.status === 'CLOSED' || (!!proposal.votingEndsAt && proposal.votingEndsAt <= now);
}

/**
 * What is wrong with a new deadline, or null. Proposed dates carry no time
 * zone, so the end of the earliest proposed day is taken in the westernmost
 * one (UTC-12): a deadline on that day is accepted wherever the admin is.
 */
export function votingEndProblem(end: Date, dates: string[], now = new Date()): string | null {
  if (Number.isNaN(end.getTime())) return 'Invalid voting deadline';
  if (end <= now) return 'The voting deadline must be in the future';
  const firstDay = dates.map((d) => d.slice(0, 10)).sort()[0];
  if (firstDay && end.getTime() > Date.parse(`${firstDay}T23:59:59.999-12:00`)) {
    return 'The voting deadline must not be after the first proposed date';
  }
  return null;
}
