#!/usr/bin/env python3
"""Read-only, local Markdown vault inspection. No network or write operations."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re

MAX_BYTES = 1024 * 1024
MAX_RESULTS = 100

def vault_root(value):
    root = Path(value).expanduser().resolve(strict=True)
    if not root.is_dir():
        raise ValueError("Vault root must be a directory")
    return root

def read_note(root, relative):
    requested = Path(relative)
    if requested.is_absolute() or not requested.parts or any(p in (".", "..") or p.startswith(".") for p in requested.parts):
        raise ValueError("Use a visible vault-relative Markdown path")
    path = root
    for part in requested.parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("Symlinks are not supported")
    if path.suffix.lower() != ".md" or not path.is_file() or not path.resolve(strict=True).is_relative_to(root):
        raise ValueError("Not a Markdown file inside the selected vault")
    # Open read-only and reject a symlink at the final component.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        import stat
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Not a regular file")
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Note exceeds the 1 MiB local read limit")
    return {"path": requested.as_posix(), "title": path.stem,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "modified": info.st_mtime, "text": raw.decode("utf-8-sig")}

def note_paths(root):
    for directory, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and not (Path(directory) / d).is_symlink())
        for name in sorted(files):
            p = Path(directory) / name
            if not name.startswith(".") and p.suffix.lower() == ".md" and not p.is_symlink():
                yield p.relative_to(root).as_posix()

def mask_markup(text):
    """Mask common Markdown constructs while retaining character/line offsets."""
    patterns = (
        r"(?ms)\A(?:\ufeff)?---[ \t]*\n.*?^---[ \t]*(?:\n|$)",
        r"(?ms)^[ \t]{0,3}(?:\x60{3,}|~{3,})[^\n]*\n.*?(?:^[ \t]{0,3}(?:\x60{3,}|~{3,})[ \t]*(?:\n|$)|\Z)",
        r"(?s)<!--.*?(?:-->|\Z)",
        r"\x60+[^\n]*?\x60+",
        r"!?\[\[[^\]]*\]\]",
        r"!?\[[^\]\n]*\]\([^\n]*?\)",
        r"!?\[[^\]\n]*\]\s*\[[^\]\n]*\]",
        r"(?m)^[ \t]{0,3}\[[^\]\n]+\]:[^\n]*",
        r"\\[\[\]]",
    )
    for pattern in patterns:
        text = re.sub(pattern, lambda m: re.sub(r"[^\n]", " ", m.group()), text)
    return text

def questions(note):
    """Candidates, not commands. Plain editorial brackets are a heuristic."""
    text = note["text"]
    masked = mask_markup(text)
    start = None
    depth = 0
    seen = {}
    for offset, char in enumerate(masked):
        if char == "[":
            if depth == 0:
                start = offset
            depth += 1
        elif char == "]" and depth:
            depth -= 1
            if depth:
                continue
            value = text[start+1:offset].strip()
            if not value or re.fullmatch(r"(?i)(?:x|\d+|[0-9,; \-–]+|\^[^\n]+|@[^ \n]+)", value):
                continue
            # Exclude shortcut reference links with definitions.
            if re.search(r"(?im)^[ \t]{0,3}\[" + re.escape(value) + r"\]:", text):
                continue
            line = text.count("\n", 0, start) + 1
            end_line = text.count("\n", 0, offset) + 1
            anchor_text = " ".join(value.split())
            occurrence = seen.get(anchor_text, 0) + 1
            seen[anchor_text] = occurrence
            anchor = hashlib.sha256((note["path"] + "\0" + anchor_text + "\0" + str(occurrence)).encode()).hexdigest()
            lines = text.splitlines()
            yield {"path": note["path"], "note_sha256": note["sha256"],
                   "anchor": anchor, "line_start": line, "line_end": end_line,
                   "question": value,
                   "context": "\n".join(lines[max(0, line-3):min(len(lines), end_line+2)])[:4000]}

def scan(root, mode, query="", limit=25):
    results, skipped = [], []
    truncated = False
    for path in note_paths(root):
        try:
            note = read_note(root, path)
        except (OSError, ValueError, UnicodeError) as exc:
            if len(skipped) < MAX_RESULTS:
                skipped.append({"path": path, "reason": type(exc).__name__})
            continue
        if mode == "questions":
            candidates = questions(note)
        else:
            terms = query.casefold().split()
            candidates = (
                {"path": path, "note_sha256": note["sha256"], "line": n,
                 "excerpt": line[:1000]}
                for n, line in enumerate(note["text"].splitlines(), 1)
                if all(term in line.casefold() for term in terms)
            )
        for candidate in candidates:
            if len(results) == limit:
                truncated = True
                return {"results": results, "skipped": skipped, "truncated": truncated}
            results.append(candidate)
    return {"results": results, "skipped": skipped, "truncated": truncated}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", required=True, help="Owner-selected local vault or permitted subtree")
    sub = parser.add_subparsers(dest="command", required=True)
    read = sub.add_parser("read")
    read.add_argument("path")
    for command in ("search", "questions"):
        action = sub.add_parser(command)
        action.add_argument("--limit", type=int, default=25, choices=range(1, MAX_RESULTS+1), metavar="1..100")
        if command == "search":
            action.add_argument("query")
    args = parser.parse_args()
    try:
        root = vault_root(args.vault)
        if args.command == "read":
            result = read_note(root, args.path)
        else:
            query = getattr(args, "query", "")
            if args.command == "search" and not query.strip():
                raise ValueError("Search query must not be blank")
            result = scan(root, args.command, query, args.limit)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError, UnicodeError) as exc:
        parser.exit(2, f"{exc}\n")

if __name__ == "__main__":
    main()
