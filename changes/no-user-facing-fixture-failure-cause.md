# Non-user-facing change: browser fixture names the failure cause

When sign-in or family setup fails, the shared authenticated Playwright fixture now adds the first line of the underlying error, with the synthetic account's email and password redacted. The family setup also reloads the family page up to three times if a development server reload discards the profile list. Nothing members see or can do changes.
