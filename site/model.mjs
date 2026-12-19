export const chapters = [
  "", "Bochner spaces", "Operators on Bochner spaces", "Banach-valued martingales", "UMD spaces",
  "Hilbert transform and Littlewood–Paley theory",
  "Random sums in Banach spaces", "Type and cotype of Banach spaces",
  "R-boundedness of operator families",
];
export const chapterNumbers = chapters.slice(1).map((_, i) => i + 1);
export const volumes = [
  { title: "Volume I", numbers: chapterNumbers.slice(0, 5) },
  { title: "Volume II", numbers: chapterNumbers.slice(5) },
];
export const statuses = { landed: "Landed", open: "Open", closed: "Closed unmerged" };
export const people = { elorist: "Emiel Lorist", jmamvanneerven: "Jan van Neerven" };
export const displayName = (account) => people[account] || account;
export const day = 86400000;

export function refreshStatus(snapshot, sourceNames, now = Date.now()) {
  const cutoff = now - 60 * 60 * 1000;
  const isRecent = (timestamp) => Date.parse(timestamp) >= cutoff;
  if (!isRecent(snapshot.generatedAt)) return { label: "Dashboard refresh overdue", delayed: true };

  const delayed = Object.entries(snapshot.sources)
    .filter(([, source]) => source.failedAt || !isRecent(source.lastSuccess))
    .map(([key]) => sourceNames[key] || key);
  if (!delayed.length) return { label: "All sources checked", delayed: false };
  const sources = new Intl.ListFormat("en").format(delayed);
  return { label: `${sources} ${delayed.length === 1 ? "check" : "checks"} delayed`, delayed: true };
}

export function leaderboard(records, chapter = 0) {
  const authors = new Map();
  for (const row of records) {
    if (row.kind !== "implementation" || (chapter && row.chapter !== chapter)) continue;
    const key = row.author.toLowerCase();
    if (!authors.has(key)) {
      authors.set(key, { author: row.author, chapters: chapters.map(() => 0), landed: 0, open: 0, closed: 0 });
    }
    const entry = authors.get(key);
    entry[row.status]++;
    if (row.status === "landed") entry.chapters[row.chapter]++;
  }
  const ordered = [...authors.values()]
    .filter((entry) => entry.landed > 0)
    .sort((a, b) => b.landed - a.landed || a.author.localeCompare(b.author, "en", { sensitivity: "base" }));
  let rank = 0;
  for (let i = 0; i < ordered.length; i++) {
    if (!i || ordered[i - 1].landed !== ordered[i].landed) rank = i + 1;
    ordered[i].rank = rank;
  }
  return ordered;
}

export function matching(records, filters) {
  const terms = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return records
    .filter((r) => {
      if (
        (filters.chapter && r.chapter !== Number(filters.chapter)) ||
        (filters.status && r.status !== filters.status) ||
        (filters.author && r.author.toLowerCase() !== filters.author.toLowerCase()) ||
        (filters.kind && r.kind !== filters.kind)
      )
        return false;
      const text =
        `#${r.number} ${r.title} ${r.author} ${displayName(r.author)} ${r.forge} ${r.reviewLabel || ""}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .sort((a, b) => b.events.at(-1).at.localeCompare(a.events.at(-1).at) || b.number - a.number);
}

export function series(records, generatedAt, range) {
  const counts = chapterNumbers.map(() => 0);
  const changes = new Map();
  const utcDay = (iso) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");
  const first = Math.min(...records.map((r) => utcDay(r.openedAt)));
  const last = Math.max(first, utcDay(generatedAt));
  const start = range === "all" ? first : Math.max(first, last - (Number(range) - 1) * day);
  for (const r of records) {
    if (r.kind !== "implementation" || r.status !== "landed") continue;
    const when = utcDay(r.landedAt);
    if (when < start) {
      counts[r.chapter - 1]++;
    } else {
      if (!changes.has(when)) changes.set(when, chapterNumbers.map(() => 0));
      changes.get(when)[r.chapter - 1]++;
    }
  }
  const points = [];
  for (let when = start; when <= last; when += day) {
    const delta = changes.get(when);
    if (delta)
      delta.forEach((value, i) => {
        counts[i] += value;
      });
    points.push({ when, counts: [...counts] });
  }
  return points;
}
