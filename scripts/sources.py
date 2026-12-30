"""Public, read-only sources for the Analysis in Banach Spaces roadmaps."""

import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

TOPICS = {
    1: "BochnerSpaces",
    2: "OperatorsOnBochnerSpaces",
    3: "BanachValuedMartingales",
    4: "UMDSpaces",
    5: "HilbertTransformAndLittlewoodPaleyTheory",
    6: "RandomSums",
    7: "TypeCotype",
    8: "RBoundedness",
}
CHAPTER = {name.casefold(): n for n, name in TOPICS.items()}
LIBRARY = "TauCetiProject/TauCeti"
GH = "https://api.github.com"
FORGE = "https://git.taucetiproject.org"
FJ = f"{FORGE}/api/v1/repos/{LIBRARY}"
ROADMAP_PULLS = f"{GH}/repos/TauCetiProject/TauCetiRoadmap/pulls"
ROADMAP = "https://github.com/TauCetiProject/TauCetiRoadmap/blob/main/TauCetiRoadmap"
RAW = "https://raw.githubusercontent.com/TauCetiProject/TauCetiRoadmap/main/TauCetiRoadmap"
PROGRESS = "https://taucetiproject.org/static/progress.json"
STATES = {"done", "partial", "untouched", "unassessed"}


def parse_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def stamp(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def github_retry_delay(error, attempt):
    """Distinguish a GitHub rate limit from a permanent 403."""
    retry = error.headers.get("Retry-After", "")
    exhausted = error.headers.get("X-RateLimit-Remaining") == "0"
    reset = error.headers.get("X-RateLimit-Reset", "")
    if exhausted and reset.isdigit():
        # Allow one second for rounding at the reset boundary.
        return max(1, int(reset) - int(time.time()) + 1, int(retry) if retry.isdigit() else 0)
    if retry.isdigit():
        return max(1, int(retry))
    if error.code == 429 or exhausted or b"rate limit" in error.read(4096).lower():
        return 60 * 2 ** attempt
    return None


def get(url, params=None, *, raw=False, optional=False):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = {"User-Agent": "analysis-in-banach-spaces/roadmap-dashboard"}
    github = urllib.parse.urlsplit(url).hostname == "api.github.com"
    if github and os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=45) as response:
                body = response.read()
                return body.decode("utf-8") if raw else json.loads(body)
        except urllib.error.HTTPError as error:
            if optional and error.code == 404:
                return None
            if github and error.code in (403, 429):
                delay = github_retry_delay(error, attempt)
                if delay is None:
                    raise
                resource = error.headers.get("X-RateLimit-Resource", "API")
                if delay > 120 or attempt == 2:
                    print(f"GitHub {resource} rate limit, deferring to next refresh", file=sys.stderr, flush=True)
                    raise
                print(f"GitHub {resource} rate limit, retrying in {delay}s", file=sys.stderr, flush=True)
                time.sleep(delay)
                continue
            if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
            delay = error.headers.get("Retry-After", "")
            if delay.isdigit() and int(delay) > 60:
                raise
            time.sleep(int(delay) if delay.isdigit() else 2 ** (attempt + 1))
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))


def markers(body, name):
    pattern = r"<!--\s*tauceti-" + name + r":v1\s+(\{[^\n]*?\})\s*-->"
    for item in re.findall(pattern, body or ""):
        try:
            data = json.loads(item)
        except ValueError:
            if name == "target":  # An edited PR body can contain an incomplete marker.
                continue
            raise
        if isinstance(data, dict):
            yield data


def assigned_chapter(issue):
    """Only explicit ownership counts. References in the surrounding prose do not."""
    body = issue.get("body") or ""
    names = {m["focus"].casefold() for m in markers(body, "target") if isinstance(m.get("focus"), str)}
    names.update(s.casefold() for s in re.findall(r"^\s*Roadmap:\s*[`*]*([\w/-]+)[`*]*\s*$", body, re.I | re.M))
    labels = {l["name"].split("/", 1)[1].casefold() for l in issue.get("labels", []) if l["name"].lower().startswith("roadmap/")}
    owners = names or labels
    return CHAPTER.get(next(iter(owners))) if len(owners) == 1 else None


def paged(url, params, size, size_key):
    for page in range(1, 10001):
        batch = get(url, {**params, size_key: size, "page": page})
        if not isinstance(batch, list):
            raise ValueError(f"Expected a list from {url}")
        yield from batch
        if len(batch) < size:
            return
    raise ValueError("Pagination did not terminate")


def github_search(term, start, end):
    # Split large time windows before hitting GitHub's 1000-result search ceiling.
    params = {"q": f"repo:{LIBRARY} is:pr {term} updated:{stamp(start)}..{stamp(end)}", "per_page": 100}
    page = 1
    while True:
        data = get(f"{GH}/search/issues", {**params, "page": page})
        if data.get("incomplete_results") or data["total_count"] > 1000:
            midpoint = start + (end - start) // 2
            midpoint = midpoint.replace(microsecond=0)
            if midpoint <= start or midpoint >= end:
                raise ValueError("Incomplete GitHub search interval")
            yield from github_search(term, start, midpoint)
            yield from github_search(term, midpoint + timedelta(seconds=1), end)
            return
        yield from data["items"]
        if page * 100 >= data["total_count"]:
            return
        page += 1


def discover(forge, start, end, full):
    if forge == "github":
        for topic in TOPICS.values():
            for term in (f'label:"roadmap/{topic}"', f'"{topic}" in:body'):
                yield from github_search(term, start, end)
        return
    base = {"type": "pulls", "state": "all", "sort": "recentupdate", "since": stamp(start), "before": stamp(end)}
    if not full:
        yield from paged(f"{FJ}/issues", base, 50, "limit")
        return
    labels = {l["name"] for l in paged(f"{FJ}/labels", {}, 50, "limit")}
    for topic in TOPICS.values():
        yield from paged(f"{FJ}/issues", {**base, "q": topic}, 50, "limit")
        if f"roadmap/{topic}" in labels:
            yield from paged(f"{FJ}/issues", {**base, "labels": f"roadmap/{topic}"}, 50, "limit")


def issue_api(forge, number):
    base = f"{GH}/repos/{LIBRARY}" if forge == "github" else FJ
    return f"{base}/issues/{number}"


def receipt(forge, number):
    trusted = {"github": {"tauceti-queue[bot]"}, "forgejo": {"kim-em", "tauceti-queue"}}
    identity = re.escape(LIBRARY) if forge == "github" else re.escape(f"forgejo:{FORGE}/{LIBRARY}@1")
    pattern = rf"<!--\s*tauceti-queue landed:{identity}#{number}:\d+:[a-f0-9]{{40}}\s*-->"
    size_key, size = ("per_page", 100) if forge == "github" else ("limit", 50)
    for comment in paged(issue_api(forge, number) + "/comments", {}, size, size_key):
        body = comment.get("body") or ""
        if (comment["user"]["login"].lower() in trusted[forge]
            and re.search(pattern, body, re.I) and "successfully merged into main" in body.lower()):
            return {"label": "Merge queue confirmation", "url": comment["html_url"]}, comment["created_at"]
    return None


def report_landings():
    result = {"github": {}, "forgejo": {}}
    for chapter, topic in TOPICS.items():
        markdown = get(f"{RAW}/{topic}/PROGRESS.md", raw=True, optional=True)
        if markdown is None:
            continue
        parts = list(markers(markdown, "progress"))
        if not parts:
            raise ValueError(f"Missing progress markers for {topic}")
        for part in parts:
            if part["roadmap"] != topic:
                raise ValueError("Mismatched roadmap progress marker")
            for pr in part["prs"]:
                if isinstance(pr, int):
                    result["github"][pr] = chapter
                elif isinstance(pr, str):
                    match = re.fullmatch(r"forgejo:https://git\.taucetiproject\.org/taucetiproject/tauceti@1#(\d+)", pr, re.I)
                    if match:
                        result["forgejo"][int(match[1])] = chapter
    return result


def unassessed_roadmap(name):
    readme = get(f"{RAW}/{name}/README.md", raw=True)
    headings = re.findall(r"^## (Layer [0-9]+):[ \t]+(.+)$", readme, re.M)
    if not headings:
        raise ValueError(f"No roadmap layers found for {name}")
    return {"layer_ids": [key for key, _ in headings],
            "layers": [f"{key}: {title}" for key, title in headings],
            "states": ["unassessed"] * len(headings), "assessment": {},
            "readme_sha": hashlib.sha256(readme.encode()).hexdigest()}


def assessments(previous=(), unpublished=()):
    payload = get(PROGRESS)
    rows = {r["name"]: r for r in payload["rows"] if r["name"] in TOPICS.values()}
    assessed = {chapter["topic"] for chapter in previous if chapter["assessmentAt"]}
    result = []
    for chapter, name in TOPICS.items():
        row = rows.get(name)
        if row is None:
            if name in assessed:
                raise ValueError(f"Previously assessed roadmap missing from export: {name}")
            if chapter in unpublished:
                # A proposal has no README on main until it merges.
                continue
            row = unassessed_roadmap(name)
        ids, titles, states = row["layer_ids"], row["layers"], row["states"]
        if not len(ids) == len(titles) == len(states) or not ids or not set(states) <= STATES:
            raise ValueError(f"Unrecognized layer schema for {name}")
        latest = row.get("status") or {}
        remaining = row["assessment"].get("remaining") or {}
        # A newer STATUS can reach main before the project exports progress.json.
        status_text = get(f"{RAW}/{name}/STATUS.md", raw=True, optional=True)
        if status_text:
            head = next(markers(status_text, "status"), {})
            cov = next(markers(status_text, "coverage"), {})
            items = cov.get("layers", [])
            if (head.get("ts", "") > (latest.get("ts") or "") and head.get("roadmap") == name
                and cov.get("roadmap") == name and head.get("to_sha") == cov.get("to_sha")
                and [item.get("id") for item in items] == ids
                and all(item.get("state") in STATES for item in items)):
                readme = get(f"{RAW}/{name}/README.md", raw=True)
                digest = hashlib.sha256(readme.encode()).hexdigest()
                if row["readme_sha"] == cov.get("readme_sha") == digest:
                    latest = head
                    states = [item["state"] for item in items]
                    remaining = {item["id"]: item.get("remaining") or "" for item in items}
        result.append({"chapter": chapter, "topic": name, "assessmentAt": latest.get("ts"),
                       "commit": latest.get("to_sha"), "roadmapUrl": f"{ROADMAP}/{name}/README.md",
                       "reportUrl": f"{ROADMAP}/{name}/STATUS.md" if latest else None,
                       "layers": [{"id": key, "title": title, "state": state, "remaining": remaining.get(key, "")}
                                  for key, title, state in zip(ids, titles, states)]})
    return result, payload["exported_at"]
