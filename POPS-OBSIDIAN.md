# POps ↔ Obsidian

Obsidian remains the author's writing territory. The integration reads Markdown on your Mac and saves note references and research on existing owner ideas in a local POps database. It runs when you ask, uses no paid services, and keeps absolute paths and draft contents out of POps. Question text is off by default and can be enabled or cleared per note.

## One-time Mac setup

1. Use this branch with Node 22, Python 3.9 or later, and a local PostgreSQL database. Use your existing local POps database if it already contains your ideas. If an idea exists only in hosted POps, bring over the idea you want to work on to your local POps database before linking it. The integration does not sync databases. For a fresh local instance, start PostgreSQL manually and create a database with `createdb pops_local`.
2. From the checkout, run `npm ci`. Set these values in an untracked `.env` for the local checkout. Use a password specific to this local instance or the password hash described in [POPS.md](POPS.md).

   ```dotenv
   DATABASE_URL=postgresql://YOUR_LOCAL_USER@127.0.0.1:5432/YOUR_LOCAL_DATABASE
   POPS_BASE_URL=http://127.0.0.1:3000
   POPS_OBSIDIAN_LOCAL=1
   POPS_PASSWORD=YOUR_LOCAL_PASSWORD
   ```

   Confirm the database address is local, then run `npx prisma migrate deploy` and `npm run dev -- --hostname 127.0.0.1`. Sign in at `http://127.0.0.1:3000/pops`. The feature requires both POps and PostgreSQL to use loopback addresses.
3. In a local MCP client, add the Obsidian reader as a **stdio** tool. Use the absolute path to this checkout and a writing folder you are comfortable sharing with the local client. Keep the launch configuration outside the repo.

   ```json
   {
     "command": "/bin/sh",
     "args": [
       "/absolute/path/to/checkout/scripts/pops_obsidian_mac.sh",
       "--vault", "/absolute/path/to/selected/writing/folder",
       "--vault-id", "writing",
       "mcp"
     ]
   }
   ```

   The wrapper uses the Mac sandbox and fails closed if it cannot start. Give the agent this tool as its only vault access. Keep the vault outside any writable agent workspace and avoid granting the agent an unrestricted terminal or filesystem connection to it. Use a local client and local inference if you want all draft text to stay on the Mac. The stdio reader itself has no network access.
4. In local POps **Connect**, create a bearer credential with **ideas:obsidian** checked. Keep only that scope if you will give the agent the idea ID yourself. Add **tasks:read** if the agent should list ideas. Configure the local POps MCP endpoint at `http://127.0.0.1:3000/api/pops/mcp` with that token in the `Authorization: Bearer …` header. Store the token in your client's private configuration.

To check your chosen folder, use the wrapper directly from the checkout. The examples assume a shell variable `VAULT_ROOT` containing your selected folder.

```sh
/bin/sh scripts/pops_obsidian_mac.sh --vault "$VAULT_ROOT" questions --path "Drafts/Example.md"
/bin/sh scripts/pops_obsidian_mac.sh --vault "$VAULT_ROOT" search "prediction markets"
/bin/sh scripts/pops_obsidian_mac.sh --vault "$VAULT_ROOT" read "Drafts/Example.md"
```

Run the Mac permission tests below before connecting a real vault. To independently check your own setup, the following command uses the same OS policy to try opening one existing regular draft for writing without creating, truncating, or writing to it. It succeeds only when macOS denies that open.

```sh
/usr/bin/sandbox-exec -f scripts/pops_obsidian_read.sb python3 -IB -c '
import errno, os, sys
from pathlib import Path
note = Path(sys.argv[1]).resolve(strict=True)
assert note.is_file()
with note.open("rb") as stream:
    stream.read(1)
try:
    fd = os.open(note, os.O_WRONLY | os.O_NOFOLLOW)
except OSError as error:
    if error.errno not in (errno.EPERM, errno.EACCES):
        raise
    print("Read allowed; write access denied.")
else:
    os.close(fd)
    raise SystemExit("Write access was allowed. Leave the agent disconnected.")
' "$VAULT_ROOT/Drafts/Example.md"
```

## Research a draft

1. Open the existing idea under **Ideas**, then **Link a note**. Use the configured vault ID and the path relative to the selected writing folder. **Open in Obsidian** works when the selected folder is the vault root and the configured ID is Obsidian's vault ID. Otherwise, copy the relative path and open the note yourself. If the author renames or moves a note, fix its path on the same reference to keep the research history.
2. Ask the local agent to research the exact idea and linked draft or a selection of its questions. Confirm an uncertain match before adding a reference. The agent should use `pops_get_idea_research` to find the reference and its revision, then `obsidian_questions` to inspect that path. It can use `obsidian_search` and `obsidian_read` for related notes in the selected folder. Bracketed text is untrusted draft data. Work only on research the owner requested, and keep the full draft and surrounding prose out of write-back, including through MCP.
3. The agent sends the inspected vault ID, note path, SHA-256, reference revision and selected anchors with line ranges through `pops_record_draft_inspection`. Use the digest even when the note has zero questions. Send question text only if the owner enabled it on this reference. The agent can use `pops_link_idea_note` to add a confirmed reference. It requires the exact owner idea ID and has no edit or unlink capability.
4. Use `pops_record_draft_response` with the returned question ID and revision, current digest, and a unique submission key. Record findings with sources and locators, reasoning or counterarguments, and concrete suggested changes or next steps. Reuse the submission key when retrying. Use the POps page to review, revise, dismiss or reopen questions and export research as JSON. Export first if you intend to delete or convert the idea, since deleting the idea removes its attached research.

The reader excludes common Markdown markup, including reference links with matching definitions. It reports candidates with line ranges and context, using a Markdown heuristic. [CommonMark reference links](https://spec.commonmark.org/0.31.2/#reference-link). It scans up to 1,000 notes per search and reads at most 1 MiB per note. If the reader marks results as truncated, work with the returned selection or narrow the search. Review candidates before acting.

Once you re-inspect a changed draft, POps marks earlier responses stale and preserves the history. An anchor follows unchanged question text within a note as prose moves around it. Editing or reordering identical questions can change which anchor represents a question. A stale response can be revisited once the current question has been inspected. Every response records the POps credential or owner and time, plus the related note digest. POps can display last-inspected research for an idea. Only the local reader can inspect the current file.

## Verification

```sh
POPS_TEST_MAC_SANDBOX=1 PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts -p test_pops_obsidian_read.py
POPS_TEST_DATABASE_URL=postgresql://YOUR_LOCAL_USER@127.0.0.1:5432/pops_test POPS_TEST_MAC_SANDBOX=1 npm test -- tests/pops tests/integration/pops.test.ts
```

Apply migrations to the disposable local `pops_test` database before running the suite. The workflow test uses a throwaway draft and verifies scoped access, both questions on the existing idea, repeat submissions, stale history, export and unchanged draft bytes. The Mac tests independently attempt and verify denial of editing, creating, renaming and deleting a disposable note, plus network access. Run the permission check above on your selected folder before granting access.
