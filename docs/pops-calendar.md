# POps dated tasks

Start date and due date are optional calendar dates. A future start date hides a task from active lists and prevents agent claims until that day; due dates alone do not defer tasks. The calendar displays start and due dates. On narrow screens it displays an agenda for the selected month. Dates use the owner's America/Los_Angeles calendar day.

Agents with tasks:read can call `pops_list_upcoming_tasks` (days defaults to 7). It returns outstanding dated tasks starting or due on or before the horizon, including earlier dates, with actionable and overdue flags. Permanent task deletion removes it from the results. No email service or per-task scheduler is necessary.

After deploying the additive POps migration, refresh the connector's tool definitions. Set the Lucid Dot transfer task's start to 2027-07-01 and due date to 2027-07-31 (external renewal is 2027-08-13). Create one daily agent check for the upcoming tool, notifying only when there are outstanding dated tasks; suppress duplicate domain-specific reminders only after the general check is verified. Review the reminder cadence with the owner.

Before merge: run the normal POps local test suite, isolated PostgreSQL integration tests with migrations applied, production build and mobile/desktop preview. Use avoid-ai-design's scanner and visual review against app/pops/DESIGN.md. Do not run migrations on the shared Reading River database.
