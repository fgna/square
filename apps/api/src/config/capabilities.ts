/**
 * Instance-wide capability switch. Omitting SQUARE_CAPABILITIES preserves the
 * complete legacy product. Explicit lists are allowlists, including an empty list.
 */
export const CAPABILITIES = ['feed', 'messages', 'events', 'courses', 'journal', 'assessments', 'testimonials', 'recordings', 'gamification', 'learning-groups', 'clubs'] as const;
/**
 * Capabilities that are never part of "unset = all capabilities": an instance
 * must list them explicitly. managed-profiles: guardian-owned child profiles (#113).
 */
export const OPT_IN_CAPABILITIES = ['managed-profiles'] as const;
export type Capability = (typeof CAPABILITIES)[number] | (typeof OPT_IN_CAPABILITIES)[number];
const KNOWN: readonly Capability[] = [...CAPABILITIES, ...OPT_IN_CAPABILITIES];

const DEPENDENCIES: Partial<Record<Capability, Capability[]>> = {};
const ROUTES: Record<Capability, RegExp[]> = {
  'learning-groups': [/^\/api\/learning-groups(?:\/|$)/],
  feed: [/^\/api\/users\/me\/announcement-emails(?:\/|$)/, /^\/api\/posts(?:\/|$)/, /^\/api\/admin\/(?:posts|moderation|reports\/posts)(?:\/|$)/],
  messages: [/^\/api\/messages(?:\/|$)/],
  events: [/^\/api\/users\/me\/(?:calendar-invites|event-reminders)(?:\/|$)/, /^\/api\/(?:events|event-proposals|calendar)(?:\/|$)/, /^\/api\/admin\/(?:events|event-proposals|reports\/events)(?:\/|$)/],
  courses: [/^\/api\/courses(?:\/|$)/, /^\/api\/admin\/(?:courses|reports\/course-progress)(?:\/|$)/],
  journal: [/^\/api\/p\/journal(?:\/|$)/, /^\/api\/users\/me\/journal-reminder(?:\/|$)/, /^\/api\/admin\/journal(?:\/|$)/],
  assessments: [/^\/api\/assessments(?:\/|$)/, /^\/api\/admin\/assessment(?:\/|$)/],
  testimonials: [/^\/api\/testimonials(?:\/|$)/, /^\/api\/admin\/testimonials(?:\/|$)/],
  gamification: [/^\/api\/gamification(?:\/|$)/],
  recordings: [/^\/api\/events\/(?:recordings(?:\/|$)|[^/]+\/recordings(?:\/|$))/],
  // Clubs have no Core routes: plugins reach them through ctx.data.clubs, which checks the switch.
  clubs: [],
  // Family mode starts under /api/auth, the only path the browser sends the adult refresh cookie to.
  'managed-profiles': [/^\/api\/family(?:\/|$)/, /^\/api\/auth\/family-device(?:\/|$)/],
};

export function parseCapabilities(value: string | undefined): ReadonlySet<Capability> {
  if (value === undefined) return new Set(CAPABILITIES);
  const names = value.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = names.filter((name) => !KNOWN.includes(name as Capability));
  if (unknown.length) throw new Error('Unknown SQUARE_CAPABILITIES: ' + unknown.join(', ') + '. Allowed: ' + KNOWN.join(', '));
  const enabled = new Set(names as Capability[]);
  for (const name of enabled) {
    for (const required of DEPENDENCIES[name] ?? []) {
      if (!enabled.has(required)) throw new Error('Capability ' + name + ' requires ' + required);
    }
  }
  return enabled;
}

export function disabledApiCapability(path: string, enabled: ReadonlySet<Capability>): Capability | undefined {
  // Express matches routes without regard to case, so this check must as well.
  const pathname = path.split('?')[0].toLowerCase();
  // Recording endpoints share the events controller, but have their own switch.
  if (ROUTES.recordings.some((pattern) => pattern.test(pathname))) {
    return enabled.has('recordings') ? undefined : 'recordings';
  }
  return KNOWN.find((name) => !enabled.has(name) && ROUTES[name].some((pattern) => pattern.test(pathname)));
}
export const instanceCapabilities = parseCapabilities(process.env.SQUARE_CAPABILITIES);
