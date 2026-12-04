# PopsWorkList

The POps v2 work list on "Your turn" (`/pops`) and "Agent queue" (`/pops/agent-queue`): tasks grouped under a heading per project, each row opening with its objective and then either a question for you or the agent's next action.

- **Provide:** tasks from `listWork` (each with `title`, `turn`, `question` or `nextAction`, `evidence`, `claimed`) and the projects list for the group headings. Tasks with no project group under "Standalone tasks".
- **Groups:** `section.pops-work-group` (28px above), the project name as a `pops-section` h2, then `ul.pops-work-list`.
- **Rows:** 16px top and bottom, a `border` hairline above every row and below the last. Separate rows with that rule only; don't add a panel or a shadow.
- **Objective:** `a.pops-work-objective`, 0.9rem, inline-block, 5px above the content, linking to the task page. It renders in `accent` because it is a plain link. `app/pops/DESIGN.md` asks for ink task titles (`a.pops-plain`), so check with the owner before adding more red titles like this.
- **Your turn rows** show a PopsQuestion.
- **Agent rows** show the next action as a paragraph, evidence links, then one line of controls: the run mode in `pops-meta` ("Execution claimed", "Automatic PR check" or "Manual run") and a "Run agent" link, followed by two PopsMore disclosures, "Redirect work" (or "Adopt into the agent queue") and "Delete task".
- **Empty states** are one muted line: "No questions waiting for you.", "No tasks awaiting agent work." Paging is a plain "More questions" / "More tasks" link.
- The agent queue opens with a "+ Add task" PopsMore above the list.

Source: `components/pops/WorkViews.tsx` (`TaskList`, `TaskControls`, `NewTask`), `app/pops/(app)/page.tsx`, `app/pops/(app)/agent-queue/page.tsx`, `app/pops/pops.css` (`.pops-work-*`).
