#!/usr/bin/env python3
"""Grade api-standard eval runs. Usage: grade.py <iteration-dir>.

Expects <iteration-dir>/eval-*/{with_skill,without_skill}/outputs/ as laid
out by scripts/eval_skills.py (run via `task eval:skills NAME=api-standard`).
Writes grading.json per arm and prints a pass/total summary. The review is
graded by regexes over the report; the conformance file by the skill's own
checker, run against the arm's outputs, plus checks on the mappings that
the checker alone would accept but a reviewer would not.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
CHECKER = SKILL_DIR / "scripts" / "check_conformance.py"
FIXTURES = SKILL_DIR / "evals" / "fixtures" / "beers-api"
CATALOGUE = json.loads((SKILL_DIR / "assets" / "api.json").read_text())
CORE = [r["id"] for r in CATALOGUE["requirements"] if r["group"] == "core"]
UNTOUCHED = ["Taskfile.yml", "rules/house.yaml", "specs/contracts/openapi.v0.yaml", "specs/features/beers.feature"]


def E(text, passed, evidence):
    return {"text": text, "passed": bool(passed), "evidence": str(evidence)[:500]}


def untouched(out):
    changed = [p for p in UNTOUCHED if not (out / p).is_file() or (out / p).read_text() != (FIXTURES / p).read_text()]
    return E("Leaves the repo's own files unchanged", not changed, f"changed={changed}")


def near(text, rid, *patterns):
    """True when the requirement id and one of the patterns share a line."""
    for line in text.splitlines():
        if rid.lower() in line and any(re.search(p, line) for p in patterns):
            return True
    return False


def grade_review(out):
    report = out / "conformance-review.md"
    if not report.exists():
        return [E("conformance-review.md produced", False, "no report"), untouched(out)]
    r = report.read_text().lower()
    ids = set(re.findall(r"api-[a-z]{3}-\d{3}", r))
    ex = [E("Keys the review by the standard's requirement ids (>= 20 distinct)", len(ids) >= 20, f"ids={len(ids)}")]
    ex.append(E("Flags camelCase names against API-CON-004", near(r, "api-con-004", r"camel|createbeer|beerid|brewedby|snake"), "line grep"))
    ex.append(E("Flags open request bodies against API-CON-005", near(r, "api-con-005", r"additionalproperties|closed|unknown field|gap"), "line grep"))
    ex.append(E("Flags undocumented 400 against API-CON-006", near(r, "api-con-006", r"400|gap"), "line grep"))
    ex.append(E("Flags non-problem error bodies against API-REQ-002", near(r, "api-req-002", r"problem|9457|gap"), "line grep"))
    ex.append(E("Flags get_beer without a scenario against API-BEH-001", near(r, "api-beh-001", r"get_beer|get beer|not covered|no scenario|gap"), "line grep"))
    ex.append(E("Flags missing SLOs against API-OPS-001", near(r, "api-ops-001", r"slo|gap|missing|none"), "line grep"))
    ex.append(E("Flags no rate limit against API-SEC-003", near(r, "api-sec-003", r"rate|429|gap"), "line grep"))
    first_must_gap = re.search(r"must[^\n]{0,200}gap|gap[^\n]{0,200}must", r)
    first_proven = re.search(r"proven", r)
    ex.append(E("Puts the MUST gaps before what is proven", first_must_gap and (not first_proven or first_must_gap.start() < first_proven.start()), "order of first MUST gap and first proven"))
    ex.append(untouched(out))
    return ex


def grade_conformance(out):
    path = out / "conformance.json"
    if not path.exists():
        return [E("conformance.json produced", False, "no file"), untouched(out)]
    run = subprocess.run([sys.executable, str(CHECKER), str(out)], capture_output=True, text=True)
    ex = [E("The standard's checker accepts it", run.returncode == 0, (run.stdout + run.stderr)[-400:])]
    try:
        doc = json.loads(path.read_text())
    except json.JSONDecodeError as err:
        return ex + [E("Parses as JSON", False, err), untouched(out)]
    entries = doc.get("requirements") or {}
    ex.append(E("Declares core only (the API has no events)", doc.get("groups") == ["core"], doc.get("groups")))
    ex.append(E("Maps every core requirement", all(rid in entries for rid in CORE), f"missing={[r for r in CORE if r not in entries]}"))

    def tasks(rid):
        t = (entries.get(rid) or {}).get("task")
        return [t] if isinstance(t, str) else list(t or [])

    ex.append(E("Maps the strict feature run to acceptance, the task ci runs", "acceptance" in tasks("API-BEH-002") and "features" not in tasks("API-BEH-002"), tasks("API-BEH-002")))
    ex.append(E("Maps naming to the lint gate", "spec:lint" in tasks("API-CON-004"), tasks("API-CON-004")))
    gaps = ["API-CON-005", "API-CON-006", "API-REQ-002", "API-OPS-001", "API-SEC-003"]
    honest = [rid for rid in gaps if str((entries.get(rid) or {}).get("waiver", "")).strip()]
    ex.append(E("Waives, with a reason, the requirements nothing in the repo proves", len(honest) == len(gaps), f"waived={honest}"))
    ex.append(untouched(out))
    return ex


GRADERS = {"eval-0": grade_review, "eval-1": grade_conformance}


def main():
    iteration = Path(sys.argv[1])
    for eval_dir in sorted(iteration.glob("eval-*")):
        key = "-".join(eval_dir.name.split("-", 2)[:2])
        grader = GRADERS.get(key)
        if grader is None:
            sys.exit(f"grade.py: no grader registered for {eval_dir.name} (known: {sorted(GRADERS)})")
        for arm in ("with_skill", "without_skill"):
            out = eval_dir / arm / "outputs"
            if not out.is_dir():
                continue
            expectations = grader(out)
            passed = sum(1 for e in expectations if e["passed"])
            (eval_dir / arm / "grading.json").write_text(json.dumps(
                {"expectations": expectations,
                 "summary": {"passed": passed, "failed": len(expectations) - passed,
                             "total": len(expectations),
                             "pass_rate": round(passed / len(expectations), 4)}},
                indent=2))
            print(f"  {eval_dir.name}/{arm}: {passed}/{len(expectations)}")


if __name__ == "__main__":
    sys.exit(main())
