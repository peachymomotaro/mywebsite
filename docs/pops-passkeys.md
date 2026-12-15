# POps passkeys rollout

The passkey is bound to https://petercurry.org (RP ID petercurry.org). Production uses a fixed HTTPS origin; preview deployments cannot enrol or sign in. The phone's passcode or biometric is verified locally, not by POps.

1. Apply the additive migration to the dedicated POps database using the existing database migration workflow: `node scripts/pops-database.mjs schema` with the direct POps database URL in the environment. Confirm the target and migration history first. If still using the shared database, review and apply the additive SQL there instead. Do not run the copy/fence operations.
2. Deploy the application without changing existing password configuration.
3. On Safari at https://petercurry.org/pops, sign in using the existing password (if forgotten, reset it securely via the deployment's environment variables; prefer the existing scrypt hash mechanism). Open Settings, enter the current password, and add a passkey.
4. Register a second recoverable credential if available. Test login in a fresh browser session on iPhone and another device; confirm an existing ChatGPT OAuth connection still works and a new authorisation can complete.
5. Only after successful tests, set `POPS_PASSWORD_DISABLED=true` in production and redeploy. Confirm password sign-in is unavailable and passkey sign-in works. Remove obsolete POps password secrets when appropriate; check any other consumers of the legacy QB password first.

Recovery: re-enable password login with a freshly generated strong password hash using privileged Vercel access if all passkeys are lost; enrol new credentials and revoke lost credentials by removing their database records after verifying identity. Password enrolment is intentionally unavailable while password login is disabled. Do not disclose passwords or private keys in chat. Existing sessions expire normally; revoke old sessions if compromise is suspected.

No change to the MCP agent authentication or OAuth token format. No production migration or credential changes are included in this PR.
