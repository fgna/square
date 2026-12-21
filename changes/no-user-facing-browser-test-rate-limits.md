# Non-user-facing change: browser test rate-limit diagnostics

The shared authenticated Playwright fixture now reports `RATE_LIMITED` when Square answers 429 on sign-in or token refresh, and the family fixture waits for the profile list after the client's normal token refresh instead of failing on the first 401. Documentation explains running longer suites on an isolated instance with the existing `THROTTLE_DISABLE=true` switch. Nothing members see or can do changes.
