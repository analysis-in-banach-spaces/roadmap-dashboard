import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { chapterNumbers, chapters, leaderboard, matching, refreshStatus, series, volumes } from "../site/model.mjs";
import { newerSnapshot, readPublication } from "../site/publication.mjs";

const seed = JSON.parse(fs.readFileSync(new URL("../data/baseline.json", import.meta.url)));
const records = seed.records.map((r) => ({ ...r, events: [{ at: r.closedAt || r.openedAt }] }));
const empty = { chapter: "", author: "", status: "", kind: "", search: "" };

test("Volume II has its own row for Chapters 6–8", () => {
  assert.deepEqual(volumes, [
    { title: "Volume I", numbers: [1, 2, 3, 4, 5] },
    { title: "Volume II", numbers: [6, 7, 8] },
  ]);
  assert.deepEqual(chapters.slice(6), [
    "Random sums in Banach spaces", "Type and cotype of Banach spaces", "R-boundedness of operator families",
  ]);
});

test("manual checks read GitHub and stale Pages snapshots recover from the data branch", async () => {
  const now = Date.parse("2026-12-08T17:00:00Z");
  const data = (when) => ({ schema: 1, records: [{}], chapters: [], sources: {}, generatedAt: when });
  const old = data("2026-12-08T15:00:00Z");
  const fresh = data("2026-12-08T16:59:00Z");
  const calls = [];
  function fetchFrom(pages, checkpoint) {
    return async (url, options) => {
      assert.equal(options.cache, "no-store");
      const source = url.startsWith("./") ? "pages" : new URL(url).hostname;
      calls.push(source);
      if (source === "api.github.com") {
        assert.equal(new URL(url).searchParams.get("ref"), "dashboard-data");
        assert.equal(options.headers.Accept, "application/vnd.github.raw+json");
      }
      const value = source === "pages" ? pages : checkpoint;
      return { ok: !!value, json: async () => value };
    };
  }
  const periodic = (pages, checkpoint) => readPublication({ now, fetcher: fetchFrom(pages, checkpoint) });
  const manual = (pages, checkpoint) => readPublication({ now, checkGitHub: true, fetcher: fetchFrom(pages, checkpoint) });
  assert.deepEqual(await periodic(fresh, null), { data: fresh, checkedGitHub: false });
  assert.deepEqual(await manual(old, fresh), { data: fresh, checkedGitHub: true });
  assert.deepEqual(await periodic(old, fresh), { data: fresh, checkedGitHub: false });
  assert.deepEqual(calls, ["pages", "api.github.com", "pages", "raw.githubusercontent.com"]);
  assert.deepEqual(await manual(old, null), { data: old, checkedGitHub: false });
  assert.deepEqual(await periodic(null, fresh), { data: fresh, checkedGitHub: false });
  assert.equal((await periodic(old, null)).data.generatedAt, old.generatedAt);
  assert.equal(newerSnapshot(fresh, old), fresh);
  assert.equal(newerSnapshot(fresh, { ...fresh }), fresh);
  await assert.rejects(manual(null, null));
});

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
  ];
  assert.deepEqual(
    leaderboard(records).map((r) => [r.author, r.landed, r.open, r.closed]),
    expected,
  );
  for (const chapter of [0, ...chapterNumbers]) {
    const ranking = leaderboard(records, chapter);
    const landed = matching(records, { ...empty, chapter, status: "landed", kind: "implementation" });
    assert.deepEqual(new Set(ranking.map((r) => r.author)), new Set(landed.map((r) => r.author)));
    for (const r of ranking) {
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
    assert.deepEqual(series(records, seed.cutoff, range).at(-1).counts, [98, 61, 0, 0, 0, 0, 0, 0]);
  }
  assert.equal(matching(records, { ...empty, search: "#52818" })[0].author, "jmamvanneerven");
});

test("new chapters credit the roadmap separately from implementation landings", () => {
  const submissions = JSON.parse(fs.readFileSync(new URL("../data/roadmap-additions.json", import.meta.url)));
  for (const submission of submissions) {
    const chapter = submission.chapter;
    const at = submission.landedAt ?? submission.openedAt;
    const roadmap = { ...submission, events: [{ at }] };
    const implementation = { ...roadmap, number: 123, kind: "implementation", status: "landed", landedAt: at };
    assert.deepEqual(leaderboard([roadmap], chapter), []);
    const both = [roadmap, implementation];
    const counts = chapterNumbers.map((n) => Number(n === chapter));
    assert.deepEqual(leaderboard(both, chapter)[0].chapters, [0, ...counts]);
    assert.deepEqual(series(both, at, "7").at(-1).counts, counts);
    assert.deepEqual(matching(both, { ...empty, chapter, kind: "roadmap" }), [roadmap]);
    assert.deepEqual(matching(both, { ...empty, chapter, kind: "implementation" }), [implementation]);
  }
});
