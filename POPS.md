# POps

See [POps database cutover](POPS-DATABASE.md) for dedicated database setup and migration. Use [POps ↔ Obsidian](POPS-OBSIDIAN.md) to connect a Mac writing folder.

Projects is the home page. It groups projects under Work, Learn, Writing, Experiments and Personal, lists each project's open tasks, and lists tasks with no project under each workspace. A task waiting on your answer is marked Your turn. Ideas hold things to think about later; they become tasks only when you turn one into a task.

## Set the owner password

Run this from the website checkout with Node.js 22. The prompt hides your
input. Only the scrypt hash is printed.

```zsh
zsh -fc '
  IFS= read -rs "pops_password?New POps password: " </dev/tty || exit 1
  print -u2
  printf "%s" "$pops_password" | node --experimental-strip-types scripts/hash-pops-password.mjs
'
```

Set the complete output as `POPS_PASSWORD_HASH` in Vercel, using a Sensitive
variable for Preview or Production. Use a separate preview password. For local
development, set the hash in your ignored `.env.local` and escape each dollar
sign as `\$` so Next.js loads it literally.

## Work with an agent

- Open **Settings → Agent connections** and use the MCP URL shown there. Reconnect and refresh discovery after updating POps. In OAuth consent, select the standing task-management permission for a trusted connection. Clients that request a specific scope list need to request `tasks:manage` explicitly. Clients that omit the scope list can use the consent checkbox. Scripts can use a scoped bearer key from the same page.
- `tasks:read` reads work and evidence. `tasks:manage` allows necessary work creation, edits, claims, outcomes and consolidation. `ideas:manage` can add or delete experimental agent ideas. `ideas:capture` lets a trusted agent capture your ideas at your explicit request. Reconnect to expand an existing grant. Each connection can be revoked independently.
- Start substantial work from **Run agent**. POps prepares a prompt and holds a 30-minute lease. Give the prompt to a POps-connected agent. It writes one outcome back through MCP before replying. If its connection cannot write, import the returned outcome JSON on the task. A stale submission is rejected.
- A successful outcome continues with one concrete action, asks one question, or permanently deletes the task. A verified repository result or a concise redundancy explanation can support deletion. If there is useful pending output, include verified delivery to an approved destination, or ask where it should go. Existing external permissions still govern delivery.
- REST clients can use `/api/pops/v2/openapi.json`. Old v1 task, decision, status and report operations return an upgrade response. Quiz, pipeline, playbook and credential endpoints retain their existing paths.

Automatic work is off by default. In an authorised deployment, set Vercel’s `CRON_SECRET`, enable merge checks in Settings and select a linked GitHub PR on each eligible task. The runner takes up to three expired or ready claims per daily invocation, uses a bounded GitHub read, and asks one question after three unsuccessful checks. For private repositories, use an optional `POPS_GITHUB_READ_TOKEN` with read access only to the linked repositories. The platform schedule starts only after deployment. [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs)

**Maintenance** prepares an explicitly requested, one-time prompt. A connected agent uses normal POps operations to resolve tasks and remove old agent ideas. Maintenance can also turn verified pre-v2 records into projects or ideas. Reclassification keeps useful content in its destination and removes the legacy task. Idea conversions require the scope for their destination collection. The run and its summary live in the external conversation.

## Maintain the library

Trusted agents can manage recommendations and versioned instructions through separate standing scopes. See [the MCP maintenance guide](POPS-MCP-MAINTENANCE.md) for grants, shared standards, rollback and the ChatGPT verification procedure.

## Learning tools

Quiz Trainer continues to upload papers at `/api/pops/v1/quiz/papers` and read marks at `/api/pops/v1/quiz/marks` with `quiz:write` and `quiz:read`. The quiz screen keeps its existing marks and shortcuts.

Anki cards appear in task evidence with **Copy inbox JSON**. The payload remains `{"version":1,"id","deck","front","back"}`. The Anki learning pipeline retains its Quiz Trainer inbox and deck conventions. Writing to that inbox requires separate owner authorisation. Keep any approved cards in the task until their transfer is verified.

## Migration and verification

The first migration adds v2 fields and leaves all existing records intact. After an authorised rollout, open Settings to review legacy records using their previous answers, runs and evidence. Adopt useful outstanding work, reclassify project-like work and ideas, deliver useful outputs, and hard-delete verified obsolete tasks. Legacy rows do not enter the new queues until explicitly adopted. The legacy columns remain temporarily to support this reconciliation. Remove them in a later migration after confirming there is no content left to convert or transfer.

Use a disposable PostgreSQL database named `pops_test` bound to localhost. Run `prisma migrate deploy` with its URL, then run `npm test` with `POPS_TEST_DATABASE_URL` pointed to it. The integration suite truncates only its POps fixtures. Rehearse migration with an existing v1 fixture as well as an empty database.

After the authorised deployment, reconnect the installed ChatGPT integration, grant `tasks:manage`, refresh discovery, and repeat the disposable create → read → advance → ask → answer → delete sequence. Repeat with a read-only connection and verify denial. Production task reconciliation is a separate operation.
