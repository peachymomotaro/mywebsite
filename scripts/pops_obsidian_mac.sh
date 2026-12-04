#!/bin/sh
# Configure the vault path in the local client's launch arguments.
set -eu
script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
python=$(command -v python3)
exec /usr/bin/sandbox-exec -f "$script_dir/pops_obsidian_read.sb" "$python" -IB "$script_dir/pops_obsidian_read.py" "$@"
