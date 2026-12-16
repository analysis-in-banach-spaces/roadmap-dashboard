"""Build a public dashboard snapshot. Each source advances only after a complete read."""

import argparse
import copy
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import sources

ROOT = Path(__file__).resolve().parents[1]
START = sources.parse_time("2026-11-12T00:00:00Z")
REVIEW_LABELS = ("awaiting-author", "changes-requested", "ready-to-merge", "bors-staging", "self-tested")


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def canonical_url(forge, number):
    if forge == "github":
        return f"https://github.com/{sources.LIBRARY}/pull/{number}"
    return f"{sources.FORGE}/{sources.LIBRARY}/pulls/{number}"


def initial_events(row):
    events = [{"type": "opened", "at": row["openedAt"]}]
    if row["status"] != "open":
        events.append({"type": row["status"], "at": row.get("landedAt") or row["closedAt"]})
    return events


def baseline():
    frozen = load_json(ROOT / "data/baseline.json")
    for row in frozen["records"]:
        row["events"] = initial_events(row)
    return {"schema": 1, "baselineAt": frozen["cutoff"], "generatedAt": frozen["cutoff"],
            "records": frozen["records"], "chapters": [], "sources": {
                name: {"lastSuccess": frozen["cutoff"] if name in ("github", "forgejo") else None}
                for name in ("github", "forgejo", "reports", "coverage")}}


def normalized(value):
    return sources.stamp(sources.parse_time(value)) if value else None


def sync_record(forge, issue, previous, report_chapter, full):
    number = issue["number"]
    url = canonical_url(forge, number)
    if not issue.get("pull_request"):
        raise ValueError(f"Expected pull request {url}")
    chapter = report_chapter or sources.assigned_chapter(issue) or (previous or {}).get("chapter")
    if chapter is None:
        return None
    status = "open" if issue["state"] == "open" else "closed"
    updated = normalized(issue["updated_at"])
    closed = normalized(issue.get("closed_at"))
    evidence = {"label": "Pull request", "url": url}
    landed_at = None
    pr = issue["pull_request"]
    if previous and previous["status"] == "landed":
        status, landed_at, evidence = "landed", previous["landedAt"], previous["evidence"]
    elif report_chapter:
        if not closed and not pr.get("merged_at"):
            # Search can trail a recent landing. Re-read the canonical record once.
            live = sources.get(sources.issue_api(forge, number))
            closed = normalized(live.get("closed_at"))
            if not closed and not (live.get("pull_request") or {}).get("merged_at"):
                raise ValueError(f"Landing report precedes the closing timestamp of {url}")
            pr = live["pull_request"]
        status, landed_at = "landed", normalized(pr.get("merged_at")) or closed
        evidence = {"label": "Roadmap progress log", "url": f"{sources.ROADMAP}/{sources.TOPICS[chapter]}/PROGRESS.md"}
    elif pr.get("merged_at") or pr.get("merged"):
        base = f"{sources.GH}/repos/{sources.LIBRARY}" if forge == "github" else sources.FJ
        detail = sources.get(f"{base}/pulls/{number}")
        if detail["base"]["ref"] == "main" and detail.get("merged_at"):
            status, landed_at = "landed", normalized(detail["merged_at"])
            evidence = {"label": "Merged into main", "url": url}
    if status == "closed" and (full or not previous or previous.get("updatedAt") != updated):
        proof = sources.receipt(forge, number)
        if proof:
            evidence, when = proof
            status, landed_at = "landed", normalized(when)
    row = {"chapter": chapter, "kind": "implementation", "forge": forge, "number": number,
           "author": issue["user"]["login"], "title": issue["title"], "url": url,
           "openedAt": normalized(issue["created_at"]), "updatedAt": updated, "status": status, "evidence": evidence}
    if closed:
        row["closedAt"] = closed
    if landed_at:
        row["landedAt"] = landed_at
    labels = {l["name"] for l in issue.get("labels", [])}
    if status == "open":
        row["reviewLabel"] = next((name for name in REVIEW_LABELS if name in labels), None)
    row["events"] = transitions(previous, row)
    return row


def transitions(previous, row):
    events = list(previous["events"]) if previous else [{"type": "opened", "at": row["openedAt"]}]
    old_status = previous["status"] if previous else "open"
    status = row["status"]
    if old_status != status:
        if status == "landed" and events[-1]["type"] == "closed":
            events.pop()  # A late queue receipt resolves the same closure.
        if status == "open":
            events.append({"type": "reopened", "at": row["updatedAt"], "observed": True})
        else:
            when = row.get("landedAt") or row.get("closedAt")
            if not when:
                raise ValueError(f"Missing transition time for {row['url']}")
            events.append({"type": status, "at": when})
    return events


def sync_roadmap(previous):
    """Track a submitted roadmap until it lands, independently of implementation PRs."""
    url = f"{sources.ROADMAP_PULLS}/{previous['number']}"
    pr = sources.get(url)
    row = {**previous, "title": pr["title"], "status": pr["state"], "updatedAt": normalized(pr["updated_at"])}
    if pr["closed_at"]:
        row["closedAt"] = normalized(pr["closed_at"])
    else:
        row.pop("closedAt", None)
    if pr["merged_at"] and pr["base"]["ref"] == "main":
        row.update(status="landed", landedAt=normalized(pr["merged_at"]),
                   evidence={"label": "Merged into main", "url": row["url"]})
        for review in sources.paged(url + "/reviews", {}, 100, "per_page"):
            if review["state"] == "APPROVED":
                row["reviewer"] = review["user"]["login"]
                row["evidence"] = {"label": "Approved by " + row["reviewer"], "url": review["html_url"]}
    row["events"] = transitions(previous, row)
    return row


def sync_forge(snapshot, forge, reports, end, force_full):
    meta = snapshot["sources"][forge]
    today = sources.stamp(end)[:10]
    topics = list(sources.TOPICS.values())
    full = force_full or meta.get("topics") != topics or (meta.get("lastFull") or "")[:10] != today
    start = START if full else max(START, sources.parse_time(meta["lastSuccess"]) - timedelta(hours=2))
    known = {row["number"]: row for row in snapshot["records"] if row["forge"] == forge and row["kind"] == "implementation"}
    found = {issue["number"]: issue for issue in sources.discover(forge, start, end, full)}
    for number in set(reports) | (set(known) if full else set()):
        if number not in found and (number not in known or known[number]["status"] != "landed"):
            found[number] = sources.get(sources.issue_api(forge, number))
    rows = dict(known)
    for number, issue in found.items():
        if not (number in known or number in reports or sources.assigned_chapter(issue)):
            continue
        row = sync_record(forge, issue, known.get(number), reports.get(number), full)
        if row:
            rows[number] = row
    retained = [r for r in snapshot["records"] if r["forge"] != forge or r["kind"] != "implementation"]
    if forge == "github":
        retained = [sync_roadmap(r) if r["kind"] == "roadmap" and r["status"] != "landed" else r
                    for r in retained]
    snapshot["records"] = retained + list(rows.values())
    if full:
        meta["lastFull"] = sources.stamp(end)
        meta["topics"] = topics


def refresh(snapshot, force_full=False):
    end = datetime.now(timezone.utc).replace(microsecond=0)
    when = sources.stamp(end)
    snapshot = copy.deepcopy(snapshot)
    snapshot["generatedAt"] = when
    known_urls = {row["url"] for row in snapshot["records"]}
    for row in load_json(ROOT / "data/roadmap-additions.json"):
        if row["url"] not in known_urls:
            snapshot["records"].append({**row, "events": initial_events(row)})
            known_urls.add(row["url"])
    errors = []

    def run(name, action):
        source = snapshot["sources"][name]
        try:
            result = action()
        except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
            print(f"{name}: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
            source["failedAt"] = when
            errors.append(name)
            return None
        source.update(lastSuccess=when)
        source.pop("failedAt", None)
        print(f"{name}: checked", flush=True)
        return result

    reports = run("reports", sources.report_landings) or {"github": {}, "forgejo": {}}
    for forge in ("github", "forgejo"):
        run(forge, lambda: sync_forge(snapshot, forge, reports[forge], end, force_full))
    unpublished = {r["chapter"] for r in snapshot["records"] if r["kind"] == "roadmap" and r["status"] != "landed"}
    coverage = run("coverage", lambda: sources.assessments(snapshot["chapters"], unpublished))
    if coverage:
        snapshot["chapters"], snapshot["sources"]["coverage"]["exportedAt"] = coverage
    return snapshot, errors


def validate(snapshot):
    if snapshot.get("schema") != 1 or len(snapshot["records"]) < 236:
        raise ValueError("Incomplete dashboard snapshot")
    urls = set()
    for row in snapshot["records"]:
        if (row["url"] in urls or row["status"] not in ("open", "closed", "landed")
            or row["chapter"] not in sources.TOPICS or not row["events"]
            or (row["status"] == "landed" and not row.get("landedAt"))):
            raise ValueError(f"Invalid record: {row['url']}")
        urls.add(row["url"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "site/dashboard.json")
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--baseline-only", action="store_true")
    args = parser.parse_args()
    snapshot = load_json(args.previous) if args.previous and args.previous.exists() else baseline()
    validate(snapshot)
    errors = []
    if not args.baseline_only:
        snapshot, errors = refresh(snapshot, args.full)
    validate(snapshot)
    snapshot["records"].sort(key=lambda r: (r["openedAt"], r["url"]))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    temp = args.output.with_suffix(".tmp")
    temp.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    os.replace(temp, args.output)
    print(f"{len(snapshot['records'])} pull requests; {len(errors)} source errors", flush=True)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as file:
            file.write(f"Collected {len(snapshot['records'])} pull requests. Delayed sources: {', '.join(errors) or 'none'}.\n")
    # Publish partial refreshes with explicit last-good timestamps. The workflow
    # records the degraded run after deploying the still-usable snapshot.
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as file:
            file.write(f"delayed={','.join(errors)}\n")


if __name__ == "__main__":
    main()
