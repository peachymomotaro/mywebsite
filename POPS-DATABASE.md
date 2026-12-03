# POps database

POps uses `POPS_DATABASE_URL`. The website's `DATABASE_URL` remains the ReadingRiver connection. Existing deployments can continue using the shared connection until the live switch. Owner sessions, OAuth grants, agent credentials, tasks, projects, ideas, quiz marks, and POps rate limits all use the POps connection.

## Set up the dedicated Neon project

Link the repository to the POps Neon production branch and apply the Postgres service. Use an isolated checkout for these commands so Neon can write its environment file there.

```sh
neon init -y --org-id "$NEON_ORG_ID" --project-id "$NEON_PROJECT_ID" --branch production --services postgres
neon deploy
```

Use the Neon-generated connection for `POPS_DATABASE_URL`. If Neon saved it as `DATABASE_URL`, map it to the POps variable and set the website's existing ReadingRiver URL separately. Set `POPS_OBSIDIAN_ENABLED=1` after applying the dedicated schema to enable scoped Obsidian research.

For migration commands, set `POPS_SOURCE_DATABASE_URL` to the original ReadingRiver direct connection and `POPS_DATABASE_URL` to the dedicated direct connection. Use the pooled destination URL for the running app if one is available.

```sh
node scripts/pops-database.mjs schema
node scripts/pops-database.mjs check
node scripts/pops-database.mjs snapshot
node scripts/pops-database.mjs verify
```

The snapshot copies existing POps data with stable IDs, references, and credential hashes. It verifies row counts and contents before committing. It copies only POps counters from the shared rate-limit table. The original stays available during this step. Add future POps migrations under `prisma/pops-migrations`.

## Switch the public app

1. Pause POps agent activity and owner edits during a short maintenance window. Have the application build and destination environment configuration ready.
2. Run `node scripts/pops-database.mjs fence`. This blocks writes to the original POps tables from existing deployments while ReadingRiver retains access to its own tables.
3. Run `node scripts/pops-database.mjs copy`. It refreshes the initial snapshot from the fenced source only if the destination still matches that snapshot. The refresh runs in one transaction and verifies the copy before committing.
4. Activate the build with the dedicated `POPS_DATABASE_URL`. Verify an owner session, existing ideas, an MCP credential, tasks and quiz access, and a POps write. Keep the original POps tables fenced so an older deployment cannot write to them.

Before destination writes begin, roll back by routing POps back to the source and running `node scripts/pops-database.mjs unfence`. After destination writes begin, reconcile those changes before switching back. Keep the original tables as a rollback copy until later cleanup.
