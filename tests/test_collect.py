import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import collect
import sources


class DashboardTest(unittest.TestCase):
    def setUp(self):
        self.seed = collect.baseline()
        self.jan = next(r for r in self.seed["records"] if r["number"] == 52818)
        self.issue = {"number": 52818, "state": "closed", "labels": [], "body": "Roadmap: BochnerSpaces",
                      "user": {"login": self.jan["author"]}, "title": self.jan["title"],
                      "created_at": self.jan["openedAt"], "closed_at": "2026-12-09T12:00:00Z",
                      "updated_at": "2026-12-09T12:00:00Z", "pull_request": {"merged_at": None}}

    def test_historical_totals_and_identity(self):
        collect.validate(self.seed)
        rows = [r for r in self.seed["records"] if r["kind"] == "implementation"]
        landed = [r for r in rows if r["status"] == "landed"]
        self.assertEqual(len(self.seed["records"]), 236)
        self.assertEqual([sum(r["chapter"] == c for r in landed) for c in (1, 2, 3)], [98, 61, 0])
        self.assertEqual([sum(r["status"] == s for r in rows) for s in ("open", "closed")], [54, 20])
        self.assertEqual(sum(r["forge"] == "forgejo" for r in landed), 2)

    def test_chapter_ownership(self):
        issue = dict(self.issue, body="Can be used downstream by BochnerSpaces.")
        self.assertIsNone(sources.assigned_chapter(issue))
        issue["labels"] = [{"name": "roadmap/BanachValuedMartingales"}]
        self.assertEqual(sources.assigned_chapter(issue), 3)
        issue["body"] = '<!--tauceti-target:v1 {"focus":"OperatorsOnBochnerSpaces","id":"Layer 1"}-->'
        self.assertEqual(sources.assigned_chapter(issue), 2)
        issue["body"] = "Roadmap: UMDSpaces"
        self.assertEqual(sources.assigned_chapter(issue), 4)
        issue["body"] = '<!--tauceti-target:v1 {"focus":"HilbertTransformAndLittlewoodPaleyTheory","id":"1.1"}-->'
        self.assertEqual(sources.assigned_chapter(issue), 5)
        issue["body"] = "Roadmap: RandomSums"
        self.assertEqual(sources.assigned_chapter(issue), 6)
        issue["body"] = '<!--tauceti-target:v1 {"focus":"TypeCotype","id":"1.1"}-->'
        self.assertEqual(sources.assigned_chapter(issue), 7)
        issue["body"] = '<!--tauceti-target:v1 {"focus":"RBoundedness","id":"1.1"}-->'
        self.assertEqual(sources.assigned_chapter(issue), 8)

    def test_new_topic_backfills_each_forge_once(self):
        end = sources.parse_time("2026-12-11T12:00:00Z")
        for forge in ("github", "forgejo"):
            meta = {"lastFull": sources.stamp(end), "lastSuccess": sources.stamp(end),
                    "topics": list(sources.TOPICS.values())[:-1]}
            snapshot = {"records": [], "sources": {forge: meta}}
            with patch.object(sources, "discover", return_value=[]) as discover:
                collect.sync_forge(snapshot, forge, {}, end, False)
                discover.assert_called_with(forge, collect.START, end, True)
                collect.sync_forge(snapshot, forge, {}, end, False)
                discover.assert_called_with(forge, end - collect.timedelta(hours=2), end, False)

    def test_newly_merged_roadmap_before_first_export(self):
        payload = {"rows": [], "exported_at": "2026-12-11T06:47:00Z"}
        readme = "## Layer 1: Finite tests\n### 1.1 Signs\n## Layer 2: Decompositions\n"
        with patch.dict(sources.TOPICS, {4: "UMDSpaces"}, clear=True), \
                patch.object(sources, "get", side_effect=[payload, readme, None]):
            chapters, exported = sources.assessments()
        self.assertEqual(exported, payload["exported_at"])
        chapter, = chapters
        self.assertIsNone(chapter["assessmentAt"])
        self.assertEqual(chapter["roadmapUrl"], f"{sources.ROADMAP}/UMDSpaces/README.md")
        self.assertEqual([(layer["title"], layer["state"]) for layer in chapter["layers"]],
                         [("Layer 1: Finite tests", "unassessed"), ("Layer 2: Decompositions", "unassessed")])

    def test_proposal_does_not_block_published_layers(self):
        payload = {"rows": [], "exported_at": "2026-12-16T03:07:43Z"}
        with patch.dict(sources.TOPICS, {6: "RandomSums", 7: "TypeCotype"}, clear=True), \
                patch.object(sources, "get", side_effect=[payload, "## Layer 1: Random sums\n", None]):
            chapters, _ = sources.assessments(unpublished={7})
        self.assertEqual([c["chapter"] for c in chapters], [6])
        self.assertEqual(chapters[0]["layers"][0]["state"], "unassessed")

    def test_proposal_automatically_picks_up_merge_and_approval_once(self):
        submissions = collect.load_json(collect.ROOT / "data/roadmap-additions.json")
        proposal = next(r for r in submissions if r["chapter"] == 7)
        proposal["events"] = collect.initial_events(proposal)
        when = "2026-12-17T12:00:00Z"
        snapshot = {"records": [proposal], "sources": {"github": {"lastSuccess": when}}}
        end = sources.parse_time(when)
        pr = {"title": proposal["title"], "state": "closed", "base": {"ref": "main"},
              "merged_at": when, "closed_at": when, "updated_at": when}
        review = {"state": "APPROVED", "user": {"login": "reviewer"}, "html_url": proposal["url"] + "#review"}
        with patch.object(sources, "discover", return_value=[]), \
                patch.object(sources, "get", side_effect=[pr, [review]]) as get:
            collect.sync_forge(snapshot, "github", {}, end, False)
            collect.sync_forge(snapshot, "github", {}, end, False)
        self.assertEqual(get.call_count, 2)
        self.assertEqual(get.call_args_list[0].args[0], f"{sources.ROADMAP_PULLS}/6632")
        row, = snapshot["records"]
        self.assertEqual((row["status"], row["reviewer"], row["landedAt"]), ("landed", "reviewer", when))
        self.assertEqual(row["evidence"]["url"], review["html_url"])
        self.assertEqual([e["type"] for e in row["events"]], ["opened", "landed"])

    def test_queue_landing_and_replay(self):
        proof = ({"label": "Queue", "url": self.jan["url"] + "#issuecomment-1"}, self.issue["closed_at"])
        with patch.object(sources, "receipt", return_value=proof):
            landed = collect.sync_record("github", self.issue, self.jan, None, False)
        with patch.object(sources, "receipt", side_effect=AssertionError):
            replay = collect.sync_record("github", self.issue, landed, None, True)
        self.assertEqual(landed, replay)
        self.assertEqual(landed["status"], "landed")
        self.assertEqual([event["type"] for event in landed["events"]], ["opened", "landed"])

    def test_closed_reopened_and_late_receipt(self):
        with patch.object(sources, "receipt", return_value=None):
            closed = collect.sync_record("github", self.issue, self.jan, None, True)
        open_issue = dict(self.issue, state="open", closed_at=None)
        reopened = collect.sync_record("github", open_issue, closed, None, False)
        self.assertEqual(reopened["events"][-1]["type"], "reopened")
        from_report = collect.sync_record("github", self.issue, closed, 1, True)
        self.assertEqual([e["type"] for e in from_report["events"]], ["opened", "landed"])

    def test_receipt_requires_trusted_author_and_exact_pr(self):
        def comment(login, number):
            return {"user": {"login": login}, "html_url": self.jan["url"], "created_at": self.issue["closed_at"],
                    "body": "Pull request successfully merged into main.\n<!-- tauceti-queue landed:TauCetiProject/TauCeti#"
                            + str(number) + ":123:" + "a" * 40 + " -->"}
        invalid = [comment("another-user", 52818), comment("tauceti-queue[bot]", 52819)]
        with patch.object(sources, "paged", return_value=invalid):
            self.assertIsNone(sources.receipt("github", 52818))
        with patch.object(sources, "paged", return_value=invalid + [comment("tauceti-queue[bot]", 52818)]):
            self.assertIsNotNone(sources.receipt("github", 52818))

    def test_partial_source_failure_preserves_baseline(self):
        old = copy.deepcopy(self.seed["records"])
        with patch.object(sources, "discover", side_effect=OSError("test outage")), \
                patch.object(sources, "report_landings", return_value={"github": {}, "forgejo": {}}), \
                patch.object(sources, "assessments", return_value=([], "2026-12-08T10:00:00Z")):
            result, errors = collect.refresh(self.seed)
            replay, _ = collect.refresh(result)
        self.assertEqual(self.seed["records"], old)
        self.assertEqual(result["records"][:len(old)], old)
        additions = result["records"][len(old):]
        self.assertEqual([(r["chapter"], r["kind"], r["number"], r.get("reviewer")) for r in additions],
                         [(4, "roadmap", 4937, "bjbraams"), (5, "roadmap", 5338, "bjbraams"),
                          (6, "roadmap", 6309, "bjbraams"), (7, "roadmap", 6632, None),
                          (8, "roadmap", 7177, "bjbraams")])
        for roadmap in additions:
            expected = [{"type": "opened", "at": roadmap["openedAt"]}]
            if roadmap["status"] == "landed":
                expected.append({"type": "landed", "at": roadmap["landedAt"]})
            self.assertEqual(roadmap["events"], expected)
        self.assertEqual(replay["records"], result["records"])
        self.assertEqual(errors, ["github", "forgejo"])
        self.assertEqual(result["sources"]["github"]["lastSuccess"], self.seed["baselineAt"])


if __name__ == "__main__":
    unittest.main()
