import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { leaderboard, matching, refreshStatus, series } from "../site/model.mjs";

const seed = JSON.parse(fs.readFileSync(new URL("../data/baseline.json", import.meta.url)));
const records = seed.records.map((r) => ({ ...r, events: [{ at: r.closedAt || r.openedAt }] }));
const empty = { chapter: "", author: "", status: "", kind: "", search: "" };

test("the banner distinguishes a missed refresh from a delayed source", () => {
  const generatedAt = "2026-12-08T13:01:55Z";
  const snapshot = {
    generatedAt,
    sources: { github: { lastSuccess: generatedAt }, forgejo: { lastSuccess: generatedAt } },
  };
  const names = { github: "GitHub", forgejo: "Forgejo" };
  const recent = Date.parse(generatedAt) + 60 * 60 * 1000;
  assert.deepEqual(refreshStatus(snapshot, names, recent), { label: "All sources checked", delayed: false });
  assert.deepEqual(refreshStatus(snapshot, names, recent + 1), { label: "Dashboard refresh overdue", delayed: true });

  snapshot.sources.github.failedAt = generatedAt;
  assert.deepEqual(refreshStatus(snapshot, names, recent), { label: "GitHub check delayed", delayed: true });
  snapshot.sources.forgejo.lastSuccess = null;
  assert.equal(refreshStatus(snapshot, names, recent).label, "GitHub and Forgejo checks delayed");
});

test("historical contributor rankings and drill-down agree for every cell", () => {
  const expected = [
    ["elorist", 85, 19, 12],
    ["jmamvanneerven", 70, 17, 5],
    ["tauceti-ai-for-science", 2, 1, 0],
    ["mm3141-bot", 1, 0, 0],
    ["pimotte-agent", 1, 12, 1],
    ["chrisflav", 0, 1, 0],
    ["MatyMal", 0, 3, 1],
    ["sflicht", 0, 1, 0],
    ["Vilin97", 0, 0, 1],
  ];
  assert.deepEqual(
    leaderboard(records).map((r) => [r.author, r.landed, r.open, r.closed]),
    expected,
  );
  for (const chapter of [0, 1, 2, 3]) {
    for (const r of leaderboard(records, chapter)) {
      for (const status of ["landed", "open", "closed"]) {
        assert.equal(
          matching(records, { ...empty, author: r.author, chapter, status, kind: "implementation" }).length,
          r[status],
        );
      }
    }
  }
});
test("date range preserves cumulative totals and PR number search", () => {
  for (const range of ["all", "30", "7"]) {
    assert.deepEqual(series(records, seed.cutoff, range).at(-1).counts, [98, 61, 0]);
  }
  assert.equal(matching(records, { ...empty, search: "#52818" })[0].author, "jmamvanneerven");
});
