# Non-user-facing change: family fixture skips onboarding

The onboarding wizard dialog has the stable id `onboarding-wizard`. The family browser fixture uses it to skip the wizard for a new synthetic guardian, because the open modal kept the family form from receiving input. The fixture also fills family-page fields again if they are reset, and names the exact step when profile creation fails. Members see no change.
