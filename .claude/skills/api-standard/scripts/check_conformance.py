#!/usr/bin/env python3
"""Check that an API repository maps every requirement of the API standard.

Usage: check_conformance.py [REPO_DIR] [--catalogue PATH]

Reads REPO_DIR/conformance.json and the standard's catalogue (by default
the api.json bundled beside this script) and fails when:

- the conformance file names a standard whose MAJOR.MINOR differs from
  the catalogue's, so the mapping was made against another version;
- an active requirement in a group the repo declares has no entry;
- an entry names an id the catalogue does not have;
- an entry has neither a task nor a waiver, or a waiver with no reason;
- a mapped task is not in the repo's Taskfile, or `task ci` never runs it.

A task counts as run by ci when ci reaches it through `task:` calls,
`deps`, or `task <name>` in a command, or when it is a gate of a
component in components.json whose files are present (those run through
the template's component:gates task).

Where `task ci` runs its parts from a script rather than from `task:`
calls (to skip a part whose files have not changed, say), conformance.json
names the tasks it runs under "ci", and those are where reachability
starts. Each must be in the Taskfile, and the script that runs them is the
repo's to keep in step.

Exit codes: 0 conformant, 1 not conformant, 2 could not run. Stdlib only,
so a template can run it straight from the installed skill.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_CATALOGUE = HERE.parent / "assets" / "api.json"

TASK_HEADER = re.compile(r"^  ['\"]?([A-Za-z0-9_.:\-]+)['\"]?:\s*$")
TASK_CALL = re.compile(r"\btask:\s*['\"]?([A-Za-z0-9_.:\-]+)")
TASK_SHELL = re.compile(r"(?:^|[\s;&|(])task((?:\s+[A-Za-z0-9_.:][A-Za-z0-9_.:\-]*)+)")
DEPS_INLINE = re.compile(r"\bdeps:\s*\[([^\]]*)\]")
DEPS_ITEM = re.compile(r"^\s*-\s*['\"]?([A-Za-z0-9_.:\-]+)['\"]?\s*$")


def read_taskfile(path: Path) -> tuple[dict[str, set[str]], set[str]]:
    """Map each task to the tasks it calls, and list the include prefixes."""
    tasks: dict[str, set[str]] = {}
    includes: set[str] = set()
    section = None
    current = None
    in_deps = False
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.rstrip()
        if line and not line.startswith(" "):
            section = line.split(":", 1)[0].strip()
            current = None
            continue
        if section == "includes":
            m = TASK_HEADER.match(line)
            if m:
                includes.add(m.group(1))
            continue
        if section != "tasks":
            continue
        m = TASK_HEADER.match(line)
        if m:
            current = m.group(1)
            tasks.setdefault(current, set())
            in_deps = False
            continue
        if current is None:
            continue
        calls = tasks[current]
        calls.update(TASK_CALL.findall(line))
        for names in TASK_SHELL.findall(line):
            calls.update(names.split())
        inline = DEPS_INLINE.search(line)
        if inline:
            calls.update(p.strip().strip("'\"") for p in inline.group(1).split(",") if p.strip())
        if re.match(r"^\s+deps:\s*$", line):
            in_deps = True
            continue
        if in_deps:
            item = DEPS_ITEM.match(line)
            if item:
                calls.add(item.group(1))
            elif line.strip():
                in_deps = False
    return tasks, includes


def component_gates(repo: Path) -> set[str]:
    """The gates of every component in components.json whose files are present."""
    path = repo / "components.json"
    if not path.is_file():
        return set()
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return set()
    found: set[str] = set()
    for component in (doc.get("components") or {}).values():
        files = component.get("files") or []
        if files and not (repo / files[0].rstrip("/")).exists():
            continue
        for names in (component.get("gates") or {}).values():
            found.update(names)
    return found


def reachable(tasks: dict[str, set[str]], start: str, extra: set[str]) -> set[str]:
    seen: set[str] = set()
    todo = [start, *extra]
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        todo.extend(tasks.get(name, ()))
    return seen


def major_minor(version: str) -> str:
    return ".".join(str(version).split(".")[:2])


def check(repo: Path, catalogue: dict, conformance: dict) -> list[str]:
    errors: list[str] = []
    want = major_minor(catalogue.get("version", ""))
    have = major_minor(conformance.get("standard", ""))
    if have != want:
        errors.append(
            f"conformance.json maps standard {conformance.get('standard')!r}; the catalogue is {catalogue.get('version')}: re-map against it"
        )
    groups = set(conformance.get("groups") or [])
    unknown_groups = groups - set(catalogue.get("groups") or {})
    for name in sorted(unknown_groups):
        errors.append(f"group {name!r} is not in the catalogue")
    if "core" not in groups:
        errors.append("groups must include core")

    by_id = {r["id"]: r for r in catalogue.get("requirements") or []}
    entries = conformance.get("requirements") or {}

    taskfile = repo / "Taskfile.yml"
    if taskfile.is_file():
        tasks, includes = read_taskfile(taskfile)
    else:
        tasks, includes = {}, set()
        errors.append("Taskfile.yml not found: no mapped task can be checked")
    roots = conformance.get("ci")
    if roots is not None and (not isinstance(roots, list) or not roots or not all(isinstance(r, str) for r in roots)):
        errors.append('"ci" must be a non-empty list of the task names task ci runs')
        roots = None
    for name in roots or []:
        if tasks and name not in tasks:
            errors.append(f'"ci" names {name!r}, which is not a task in Taskfile.yml')
    if roots:
        run_by_ci = set()
        for name in roots:
            run_by_ci |= reachable(tasks, name, set())
        run_by_ci |= reachable(tasks, "ci", component_gates(repo))
    else:
        run_by_ci = reachable(tasks, "ci", component_gates(repo)) if "ci" in tasks else set()
    if tasks and "ci" not in tasks:
        errors.append("Taskfile.yml has no ci task, so nothing is run by the definition of done")

    for rid, req in by_id.items():
        if req.get("status", "active") != "active" or req.get("group") not in groups:
            continue
        if rid not in entries:
            errors.append(f"{rid} ({req['level']}): not mapped to a task or a waiver")

    for rid, entry in sorted(entries.items()):
        if rid not in by_id:
            errors.append(f"{rid}: not in the catalogue")
            continue
        if by_id[rid].get("group") not in groups:
            errors.append(f"{rid}: belongs to group {by_id[rid].get('group')!r}, which this repo does not declare")
        if not isinstance(entry, dict):
            errors.append(f"{rid}: entry must be an object with task or waiver")
            continue
        names = entry.get("task")
        names = [names] if isinstance(names, str) else list(names or [])
        waiver = entry.get("waiver")
        if waiver is not None and not str(waiver).strip():
            errors.append(f"{rid}: a waiver needs its reason")
        if not names and waiver is None:
            errors.append(f"{rid}: needs a task that proves it, or a waiver with a reason")
        for name in names:
            prefix = name.split(":", 1)[0]
            if name not in tasks and prefix not in includes:
                errors.append(f"{rid}: task {name!r} is not in Taskfile.yml")
            elif name in tasks and name not in run_by_ci:
                errors.append(f"{rid}: task {name!r} is not run by task ci")
    return errors


def main(argv: list[str]) -> int:
    args = list(argv)
    catalogue_path = DEFAULT_CATALOGUE
    if "--catalogue" in args:
        i = args.index("--catalogue")
        if i + 1 >= len(args):
            print("check_conformance: --catalogue needs a path", file=sys.stderr)
            return 2
        catalogue_path = Path(args[i + 1])
        del args[i : i + 2]
    repo = Path(args[0]) if args else Path(".")
    try:
        catalogue = json.loads(catalogue_path.read_text(encoding="utf-8"))
        conformance = json.loads((repo / "conformance.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"check_conformance: {exc}", file=sys.stderr)
        return 2
    errors = check(repo, catalogue, conformance)
    for error in errors:
        print(f"ERROR: {error}")
    if errors:
        return 1
    entries = conformance.get("requirements") or {}
    waived = sum(1 for e in entries.values() if isinstance(e, dict) and e.get("waiver"))
    print(f"check_conformance: conformant to standard {catalogue['version']}: {len(entries)} requirement(s) mapped, {waived} waived.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
