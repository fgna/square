# Calendar subscriptions

Settings offers an RSVP-only calendar and an independent opt-in all-events calendar. The latter exports the same materialized events available to active signed-in members (including events without an RSVP). Deactivation invalidates the all-events link; enabling again issues a different one. Existing RSVP-only links are unchanged.

Set API_URL to the externally reachable HTTPS API origin. Google Calendar fetches subscriptions from its own servers; a local-only address will not work. Paste the copied URL into Google Calendar's Add calendar / From URL. Clients control refresh frequency. The feed is read-only. Square has no distinct all-day event field today; existing event timestamps are exported as UTC.

Treat feed URLs as bearer secrets. Configure every reverse proxy and external access log to suppress/redact /api/calendar/<token>/feed.ics and /api/calendar/all/<token>/feed.ics before enabling external access. Do not send these links to analytics or error reporting. External clients may retain previously fetched data after revocation.

Apply the additive Prisma migration using the normal staging and backup procedure before running the new API. Validate enable, copy, client subscription, edit/delete, revoke, re-enable, and inactive-user rejection with synthetic events before production rollout.
