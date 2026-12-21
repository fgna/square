# Non-user-facing change: family fixture refills reset fields

The shared authenticated Playwright fixture now fills family-page fields again if a remount resets them, waits for the session requests to settle before typing, and names the exact step (password field, name field, create button, server answer) when profile creation fails. Nothing members see or can do changes.
