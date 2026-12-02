import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("reader", Path(__file__).with_name("pops_obsidian_read.py"))
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)

class VaultReaderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "vault"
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
        for name in ("../secret.md", str(outside), "link.md", "folder/secret.md", ".hidden.md"):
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

if __name__ == "__main__":
    unittest.main()
