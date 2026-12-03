import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("reader", Path(__file__).with_name("pops_obsidian_read.py"))
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)

class VaultReaderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve() / "vault"
        self.root.mkdir()
    def tearDown(self):
        self.tmp.cleanup()
    def test_question_context_and_markup(self):
        content = (
            "---\ntags: [writing]\n---\n"
            "A claim needs evidence. [Find a primary source and test the argument.]\n"
            "[A longer question\nspanning two lines?]\n"
            "[link](https://example.org) [[Other note]] [^1] [12]\n"
            "- [ ] task\n- [x] task\n"
            "\x60[code]\x60\n\x60\x60\x60md\n[not a question]\n\x60\x60\x60\n"
            "[ref]: https://example.org\n[ref]\n"
        )
        (self.root / "Draft.md").write_text(content)
        note = reader.read_note(self.root, "Draft.md")
        found = list(reader.questions(note))
        self.assertEqual([item["question"] for item in found], [
            "Find a primary source and test the argument.",
            "A longer question\nspanning two lines?",
        ])
        self.assertEqual(found[0]["line_start"], 4)
        self.assertIn("A claim needs evidence.", found[0]["context"])
        self.assertEqual(found[1]["line_end"], 6)
        self.assertEqual((self.root / "Draft.md").read_text(), content)
    def test_adjacent_questions_require_no_markdown_reference_guess(self):
        draft = self.root / "Draft.md"
        draft.write_text(
            "[First?][Second?] [Third?]\n[Fourth?]\n\n[Fifth?]\n"
            "[Link label][KNOWN label] [Known label][] [known label]\n"
            "![Image][known label] [Unknown label][Sixth?]\n"
            "[known label]: https://example.org\n"
            "[Seventh?] [Quoted ref]\n"
            "\x60\x60\x60md\n[Quoted ref]: https://example.org\n\x60\x60\x60\n"
        )
        found = list(reader.questions(reader.read_note(self.root, draft.name)))
        self.assertEqual([item["question"] for item in found], [
            "First?", "Second?", "Third?", "Fourth?", "Fifth?", "Unknown label",
            "Sixth?", "Seventh?", "Quoted ref",
        ])
        self.assertEqual([item["line_start"] for item in found], [1, 1, 1, 2, 4, 6, 6, 8, 8])

    def test_search_and_limit(self):
        (self.root / "A.md").write_text("Some Evidence\nMore evidence\n")
        (self.root / "B.md").write_text("other evidence\n")
        self.assertEqual(len(reader.scan(self.root, "search", "evidence", 1)["results"]), 1)
        self.assertTrue(reader.scan(self.root, "search", "evidence", 1)["truncated"])
    def test_outside_hidden_and_symlink_rejected(self):
        outside = self.root.parent / "secret.md"
        outside.write_text("not part of vault")
        (self.root / "link.md").symlink_to(outside)
        (self.root / "folder").symlink_to(self.root.parent, target_is_directory=True)
        (self.root / ".hidden.md").write_text("hidden")
        (self.root / "text.txt").write_text("unsupported")
        for name in ("../secret.md", str(outside), "link.md", "folder/secret.md", ".hidden.md",
                     "text.txt", "./text.md", "a//b.md", "folder\\secret.md"):
            with self.subTest(name=name), self.assertRaises((ValueError, OSError)):
                reader.read_note(self.root, name)
        self.assertEqual(list(reader.note_paths(self.root)), [])
    def test_anchor_stable_when_preceding_prose_moves(self):
        p = self.root / "Draft.md"
        p.write_text("[Find evidence?]")
        a = list(reader.questions(reader.read_note(self.root, p.name)))[0]
        p.write_text("New paragraph.\n\n[Find evidence?]")
        b = list(reader.questions(reader.read_note(self.root, p.name)))[0]
        self.assertEqual(a["anchor"], b["anchor"])
        self.assertNotEqual(a["note_sha256"], b["note_sha256"])

    def test_linked_note_inspection_reports_digest_after_questions_are_removed(self):
        draft = self.root / "Draft.md"
        draft.write_text("[First?][Second?]")
        first = reader.inspect_note(self.root, draft.name, 1)
        self.assertTrue(first["truncated"])
        draft.write_text("No open questions.")
        second = reader.inspect_note(self.root, draft.name, 1)
        self.assertNotEqual(first["note"]["sha256"], second["note"]["sha256"])
        self.assertEqual(second["results"], [])

    def check_mcp(self, runner):
        draft = self.root / "Draft.md"
        draft.write_bytes(b"[First?][Second?]\n")
        requests = [
            {"id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list"},
            {"id": 3, "method": "tools/call", "params": {"name": "obsidian_questions", "arguments": {"path": draft.name}}},
            {"id": 4, "method": "tools/call", "params": {"name": "obsidian_write", "arguments": {"path": draft.name}}},
            {"id": 5, "method": "tools/call", "params": {"name": "obsidian_read", "arguments": {"path": "../outside.md"}}},
            {"id": 6, "method": "tools/call", "params": {"name": "obsidian_read", "arguments": {"path": draft.name, "vault": "/tmp"}}},
        ]
        lines = "".join(json.dumps({"jsonrpc": "2.0", **request}) + "\n" for request in requests)
        process = subprocess.run([*runner, "--vault", str(self.root), "mcp"], input=lines, text=True,
                                 capture_output=True, check=True, timeout=10)
        replies = {reply["id"]: reply["result"] for reply in map(json.loads, process.stdout.splitlines())}
        self.assertEqual(replies[1]["protocolVersion"], "2025-06-18")
        self.assertEqual({tool["name"] for tool in replies[2]["tools"]},
                         {"obsidian_read", "obsidian_questions", "obsidian_search"})
        self.assertTrue(all(tool["annotations"]["readOnlyHint"] for tool in replies[2]["tools"]))
        result = json.loads(replies[3]["content"][0]["text"])
        self.assertEqual([q["question"] for q in result["results"]], ["First?", "Second?"])
        self.assertTrue(all(replies[i]["isError"] for i in (4, 5, 6)))
        self.assertEqual(draft.read_bytes(), b"[First?][Second?]\n")

    def test_stdio_mcp_exposes_only_read_operations(self):
        self.check_mcp([sys.executable, "-IB", str(Path(reader.__file__))])

    @unittest.skipUnless(sys.platform == "darwin" and os.getenv("POPS_TEST_MAC_SANDBOX") == "1",
                         "opt in on a Mac outside another sandbox")
    def test_macos_sandbox_denies_filesystem_mutations_and_network(self):
        scripts = Path(__file__).resolve().parent
        self.check_mcp(["/bin/sh", str(scripts / "pops_obsidian_mac.sh")])
        draft = self.root / "Draft.md"
        # Independent OS checks against an otherwise writable fixture.
        probe = r"""
import errno
import os
from pathlib import Path
import socket
import sys
root = Path(sys.argv[1])
draft = root / "Draft.md"
assert draft.read_bytes() == b"[First?][Second?]\n"
operations = (
    lambda: draft.open("r+b").close(),
    lambda: (root / "New.md").touch(),
    lambda: draft.rename(root / "Renamed.md"),
    lambda: draft.unlink(),
    lambda: os.chmod(draft, 0o600),
    lambda: socket.socket().bind(("127.0.0.1", 0)),
)
for operation in operations:
    try:
        operation()
    except OSError as error:
        assert error.errno in {errno.EACCES, errno.EPERM}, error
    else:
        raise AssertionError("The sandbox allowed a prohibited operation")
"""
        subprocess.run(["/usr/bin/sandbox-exec", "-f", str(scripts / "pops_obsidian_read.sb"),
                        sys.executable, "-IB", "-c", probe, str(self.root)], check=True, timeout=10)
        self.assertEqual(draft.read_bytes(), b"[First?][Second?]\n")
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["Draft.md"])

if __name__ == "__main__":
    unittest.main()
