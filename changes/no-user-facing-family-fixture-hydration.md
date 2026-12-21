# Non-user-facing change: family fixture waits for hydration

The shared authenticated Playwright fixture now waits until React has hydrated the family-page fields before filling them, and clicks a button only once it is enabled. Before, a slow development server could reset the typed password, so the create button stayed disabled and no profile was created. Playwright timeouts are now reported as `TIMEOUT` instead of `FORM_OR_SESSION_FAILURE`. Nothing members see or can do changes.
