import { chapterNumbers, chapters, displayName, leaderboard, matching, refreshStatus, series, statuses, volumes } from "./model.mjs";
import { historyChart } from "./chart.mjs";
import { newerSnapshot, readPublication } from "./publication.mjs";

const byId = (id) => document.getElementById(id);
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function link(text, href) {
  const node = make("a", text);
  const url = new URL(href, location.href);
  if (["https:", "http:"].includes(url.protocol)) node.href = url.href;
  return node;
}
function button(text, label, action, className) {
  const node = make("button", text, className);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.addEventListener("click", action);
  return node;
}
const dt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Amsterdam",
  timeZoneName: "short",
});
const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/Amsterdam",
});
const formatDate = (iso) => (iso ? dt.format(new Date(iso)) : "Awaiting first check");
const names = {
  github: "GitHub",
  forgejo: "Forgejo",
  reports: "Chapter merge reports",
  coverage: "Roadmap assessments",
};
const layerNames = { done: "Done", partial: "Partial", untouched: "Untouched", unassessed: "Unassessed" };
const filterInputs = {
  search: "search",
  chapter: "filter-chapter",
  author: "filter-author",
  status: "filter-status",
  kind: "filter-kind",
};
const pageSize = 15;
const drawHistory = historyChart(byId("chart"), byId("chart-values"));
let snapshot;
let page = 0;
let fetching = false;
let firstRender = true;
let watchUntil = 0;
let nextGitHubCheck = 0;
const checkTime = new Intl.DateTimeFormat("en-GB", {
  timeStyle: "medium", timeZone: "Europe/Amsterdam",
});

function options(select, choices) {
  const previous = select.value;
  select.replaceChildren(...choices.map(([value, name]) => new Option(name, value)));
  if (choices.some(([v]) => v === previous)) select.value = previous;
}
const chapterOptions = [
  ["", "All chapters"],
  ...chapterNumbers.map((n) => [String(n), "Chapter " + n]),
];
options(byId("rank-chapter"), chapterOptions);
options(byId("filter-chapter"), chapterOptions);

function filters() {
  return Object.fromEntries(Object.entries(filterInputs).map(([field, id]) => [field, byId(id).value]));
}
function writeFilters() {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(filters())) {
    if (v) url.searchParams.set(k, v);
    else url.searchParams.delete(k);
  }
  history.replaceState(null, "", url);
}
function drill(fields) {
  for (const [k, id] of Object.entries(filterInputs)) byId(id).value = String(fields[k] || "");
  page = 0;
  writeFilters();
  renderLedger();
  byId("requests-title").focus({ preventScroll: true });
  byId("requests").scrollIntoView({ block: "start" });
}
function countCell(value, description, fields, emphasize = false) {
  const cell = make("td", undefined, "num");
  cell.append(
    button(
      String(value),
      `${description}, ${value} pull requests`,
      () => drill({ ...fields, kind: "implementation" }),
      emphasize ? "count-btn landed-number" : "count-btn",
    ),
  );
  return cell;
}
function baseTable(label, headers) {
  const table = make("table");
  table.setAttribute("aria-label", label);
  const header = table.createTHead().insertRow();
  for (const [title, numeric] of headers) {
    const th = make("th", title, numeric ? "num" : "");
    th.scope = "col";
    header.append(th);
  }
  table.createTBody();
  return table;
}

function roadmapFor(chapter) {
  return snapshot.records.find((r) => r.chapter === chapter && r.kind === "roadmap");
}

function renderVolume({ title, numbers }, index) {
  const volume = make("section");
  const label = make("h2", title, "volume-title");
  label.id = "volume-" + (index + 1);
  volume.setAttribute("aria-labelledby", label.id);
  const cards = make("div", undefined, "cards");
  cards.style.setProperty("--columns", numbers.length);
  for (const chapter of numbers) {
    const rows = snapshot.records.filter((r) => r.chapter === chapter && r.kind === "implementation");
    const card = make("article", undefined, "card ch" + chapter);
    const caption = make("p", "Chapter " + chapter, "section-label");
    const roadmap = roadmapFor(chapter);
    if (roadmap?.status === "open") caption.append(link("Roadmap under review", roadmap.url));
    const heading = make("h3");
    const anchor = link(chapters[chapter], "#layer-" + chapter);
    anchor.addEventListener("click", () => {
      const details = byId("layer-" + chapter);
      if (details) details.open = true;
    });
    heading.append(anchor);
    const metrics = make("div", undefined, "metrics");
    for (const [status, label] of Object.entries(statuses)) {
      const count = rows.filter((r) => r.status === status).length;
      const metric = button(
        "",
        `Chapter ${chapter}, ${count} ${label} implementation pull requests`,
        () => drill({ chapter, status, kind: "implementation" }),
        "metric",
      );
      metric.append(make("strong", count), make("span", label));
      metrics.append(metric);
    }
    card.append(caption, heading, metrics);
    cards.append(card);
  }
  volume.append(label, cards);
  return volume;
}

function renderRank() {
  const chapter = Number(byId("rank-chapter").value);
  const visible = chapter ? [] : chapterNumbers;
  const headers = [
    ["Rank"],
    ["Contributor"],
    ...visible.map((n) => ["Ch. " + n, true]),
    ["Landed", true],
    ["Open", true],
    ["Closed", true],
  ];
  const table = baseTable("Contributors", headers);
  table.tHead.rows[0].lastChild.title = "Closed unmerged";
  const ranking = leaderboard(snapshot.records, chapter);
  if (!ranking.length) {
    const cell = table.tBodies[0].insertRow().insertCell();
    cell.colSpan = headers.length;
    cell.textContent = "No contributors have landed an implementation PR here yet.";
  }
  for (const r of ranking) {
    const tr = table.tBodies[0].insertRow();
    const who = make("td", displayName(r.author), "author");
    who.title = r.author;
    tr.append(make("td", r.rank, "rank"), who);
    for (const n of visible)
      tr.append(
        countCell(r.chapters[n], `${r.author}, chapter ${n}, landed`, {
          author: r.author,
          chapter: n,
          status: "landed",
        }),
      );
    for (const status of Object.keys(statuses))
      tr.append(
        countCell(
          r[status],
          `${r.author}, ${statuses[status]}`,
          { author: r.author, chapter, status },
          status === "landed",
        ),
      );
  }
  const total = table.createTFoot().insertRow();
  const label = make("th", "All implementation PRs");
  label.colSpan = 2;
  label.scope = "row";
  total.append(label);
  for (const n of visible) {
    const count = ranking.reduce((sum, r) => sum + r.chapters[n], 0);
    total.append(countCell(count, `All contributors, chapter ${n}, landed`, { chapter: n, status: "landed" }));
  }
  const implementations = snapshot.records.filter((r) => r.kind === "implementation" && (!chapter || r.chapter === chapter));
  for (const status of Object.keys(statuses)) {
    const count = implementations.filter((r) => r.status === status).length;
    total.append(countCell(count, `All contributors, ${statuses[status]}`, { chapter, status }, status === "landed"));
  }
  byId("rank-table").replaceChildren(table);
}

function renderHistory() {
  drawHistory(series(snapshot.records, snapshot.generatedAt, byId("range").value));
}
const legend = byId("legend");
for (const n of chapterNumbers) {
  const item = make("span");
  const line = make("i", undefined, "ch" + n);
  item.append(line, "Ch. " + n);
  legend.append(item);
}

function renderLayers() {
  const container = byId("layers");
  const expanded = new Set([...container.querySelectorAll("details[open]")].map((n) => n.id));
  container.replaceChildren();
  for (const number of chapterNumbers) {
    const chapter = snapshot.chapters.find((c) => c.chapter === number);
    const layers = chapter?.layers ?? [];
    const counts = {};
    for (const layer of layers) counts[layer.state] = (counts[layer.state] || 0) + 1;
    const details = make("details");
    details.id = "layer-" + number;
    details.open = expanded.has(details.id) || (firstRender && location.hash === "#" + details.id);
    const summary = make("summary");
    const title = make("span", undefined, "section-title");
    title.append(make("small", "Ch. " + number), " ", chapters[number]);
    const track = make("span", undefined, "track");
    track.setAttribute("aria-hidden", "true");
    for (const layer of layers) track.append(make("span", undefined, layer.state));
    const parts = Object.keys(layerNames)
      .filter((key) => counts[key])
      .map((key) => counts[key] + " " + key);
    const body = make("div", undefined, "layer-detail");
    const meta = make("p", undefined, "layer-meta");
    if (!chapter) {
      const roadmap = roadmapFor(number);
      if (roadmap && roadmap.status !== "landed") {
        parts.push(roadmap.status === "open" ? "Roadmap under review" : "Roadmap closed unmerged");
        meta.append(link("View roadmap proposal #" + roadmap.number, roadmap.url));
      } else {
        parts.push("Awaiting roadmap data");
        meta.append("No roadmap data yet. ");
        if (roadmap) meta.append(link("View roadmap submission", roadmap.url));
      }
    } else if (chapter.assessmentAt) {
      meta.append(
        link("Assessment of " + shortDate.format(new Date(chapter.assessmentAt)), chapter.reportUrl),
      );
      if (chapter.commit)
        meta.append(
          " · ",
          link(
            "Library commit " + chapter.commit.slice(0, 7),
            "https://github.com/TauCetiProject/TauCeti/commit/" + chapter.commit,
          ),
        );
      meta.append(" · ");
    } else meta.append("Awaiting the first roadmap assessment. ");
    if (chapter) meta.append(link("Read the roadmap", chapter.roadmapUrl));
    summary.append(title, track, make("span", parts.join(" · "), "layer-summary"));
    const list = make("ul");
    for (const layer of layers) {
      const item = make("li");
      item.append(
        make("span", layerNames[layer.state], "badge " + layer.state),
        document.createTextNode(layer.title),
      );
      if (layer.remaining) item.append(make("p", layer.remaining));
      list.append(item);
    }
    body.append(meta);
    if (layers.length) body.append(list);
    details.append(summary, body);
    container.append(details);
  }
}

function renderActivity() {
  const events = snapshot.records.flatMap((r) => r.events.map((event) => ({ r, event })));
  events.sort((a, b) => b.event.at.localeCompare(a.event.at) || b.r.number - a.r.number);
  const list = byId("event-list");
  list.replaceChildren();
  const eventNames = { opened: "Opened", landed: "Landed", closed: "Closed", reopened: "Reopened" };
  for (const { r, event } of events.slice(0, 7)) {
    const li = make("li");
    const time = make("time", formatDate(event.at));
    time.dateTime = event.at;
    li.append(
      time,
      make("span", eventNames[event.type], "badge " + event.type),
      link(`#${r.number} · ${r.title}`, r.url),
      make("span", `Ch. ${r.chapter} · ${displayName(r.author)}`, "by"),
    );
    list.append(li);
  }
}

function renderLedger() {
  if (!snapshot) return;
  const items = matching(snapshot.records, filters());
  const numPages = Math.max(1, Math.ceil(items.length / pageSize));
  page = Math.max(0, Math.min(page, numPages - 1));
  const start = page * pageSize;
  const table = baseTable("Matching pull requests", [
    ["Pull request"],
    ["Chapter"],
    ["Contributor"],
    ["Status"],
    ["Evidence"],
  ]);
  for (const r of items.slice(start, start + pageSize)) {
    const tr = table.tBodies[0].insertRow();
    const title = make("td", undefined, "pr-title");
    title.append(
      link(`#${r.number} · ${r.title}`, r.url),
      make(
        "span",
        `${names[r.forge]} · ${r.kind === "roadmap" ? "Original roadmap" : "Implementation"}`,
        "sub",
      ),
    );
    const status = make("td");
    status.append(make("span", statuses[r.status], "badge " + r.status));
    if (r.reviewLabel) status.append(make("span", r.reviewLabel, "sub"));
    const evidence = make("td");
    evidence.append(link(r.evidence.label, r.evidence.url));
    tr.append(
      title,
      make("td", "Ch. " + r.chapter),
      make("td", displayName(r.author), "author"),
      status,
      evidence,
    );
  }
  byId("pr-table").replaceChildren(table);
  byId("count").textContent = items.length
    ? `${start + 1}–${Math.min(start + pageSize, items.length)} of ${items.length} PRs`
    : "No pull requests match these filters.";
  byId("prev").disabled = page === 0;
  byId("next").disabled = page + 1 >= numPages;
}

function renderSources() {
  const credits = byId("credits"),
    times = byId("source-times");
  credits.replaceChildren();
  for (const r of snapshot.records
    .filter((item) => item.kind === "roadmap")
    .sort((a, b) => a.chapter - b.chapter)) {
    const item = make("li");
    item.append(link("Chapter " + r.chapter, r.url), " submitted by " + displayName(r.author));
    if (r.reviewer) item.append(", approved by ", link(r.reviewer, r.evidence.url));
    else item.append(" · " + statuses[r.status]);
    credits.append(item);
  }
  times.replaceChildren();
  for (const [key, s] of Object.entries(snapshot.sources))
    times.append(
      make(
        "li",
        `${names[key]} · ${formatDate(s.lastSuccess)}${s.failedAt ? " · check failed " + formatDate(s.failedAt) : ""}`,
      ),
    );
  const status = refreshStatus(snapshot, names);
  byId("sync-label").textContent = status.label;
  byId("sync-label").classList.toggle("late", status.delayed);
  byId("sync-time").textContent = "Snapshot " + formatDate(snapshot.generatedAt);
}

function render() {
  byId("content").hidden = false;
  const authors = [...new Set(snapshot.records.map((r) => r.author))].sort((a, b) =>
    displayName(a).localeCompare(displayName(b)),
  );
  options(byId("filter-author"), [["", "Everyone"], ...authors.map((name) => [name, displayName(name)])]);
  if (firstRender) {
    const query = new URLSearchParams(location.search);
    for (const [key, id] of Object.entries(filterInputs)) if (query.has(key)) byId(id).value = query.get(key);
  }
  byId("cards").replaceChildren(...volumes.map(renderVolume));
  renderRank();
  renderLayers();
  renderHistory();
  renderActivity();
  renderLedger();
  renderSources();
  firstRender = false;
}

function feedback(message, className = "refresh-feedback") {
  const notice = byId("load-status");
  notice.className = className;
  notice.textContent = message;
}

async function refresh(manual = false) {
  if (fetching) return;
  fetching = true;
  const button = byId("refresh");
  button.disabled = true;
  button.textContent = "Checking…";
  const watching = Date.now() < watchUntil;
  if (manual) {
    feedback("Checking GitHub for a newer snapshot…");
  }
  try {
    const checkGitHub = manual || (watching && Date.now() >= nextGitHubCheck);
    if (checkGitHub) nextGitHubCheck = Date.now() + 60000;
    const { data, checkedGitHub } = await readPublication({ checkGitHub });
    const previous = snapshot;
    const next = newerSnapshot(previous, data);
    if (next !== previous) {
      snapshot = next;
      render();
    } else renderSources();
    if (previous && next !== previous) {
      feedback("Loaded new source data from " + formatDate(next.generatedAt) + ".");
      watchUntil = 0;
    } else if (manual && !checkedGitHub) {
      feedback("Showing the last published data. The GitHub checkpoint could not be verified.", "error");
    } else if (manual) {
      feedback(`Checked GitHub at ${checkTime.format(new Date())} Amsterdam time. The latest snapshot is from ${formatDate(next.generatedAt)}.`);
    } else if (watchUntil && !watching) {
      watchUntil = 0;
      feedback("A newer snapshot has yet to appear. You can check the run on GitHub.");
    } else if (byId("load-status").className === "error" && !watching) {
      feedback("Dashboard data loaded.");
    }
  } catch {
    feedback(snapshot
      ? "The latest snapshot could not be loaded. Showing the last available data."
      : "Dashboard data could not be loaded. Use Check for updates to try again.", "error");
    byId("sync-label").textContent = "Snapshot unavailable";
    byId("sync-label").classList.add("late");
  } finally {
    fetching = false;
    button.textContent = "Check for updates";
    button.disabled = false;
  }
}
for (const id of Object.values(filterInputs)) {
  byId(id).addEventListener(id === "search" ? "input" : "change", () => {
    page = 0;
    writeFilters();
    renderLedger();
  });
}
byId("rank-chapter").addEventListener("change", renderRank);
byId("range").addEventListener("change", renderHistory);
byId("prev").addEventListener("click", () => {
  page--;
  renderLedger();
});
byId("next").addEventListener("click", () => {
  page++;
  renderLedger();
});
byId("clear").addEventListener("click", () => drill({}));
byId("refresh").addEventListener("click", () => refresh(true));
byId("run-refresh").addEventListener("click", () => {
  watchUntil = Date.now() + 10 * 60000;
  nextGitHubCheck = 0;
  feedback("Maintainers can choose Run workflow on GitHub and confirm. This page will load the new snapshot when it is ready.");
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
setInterval(() => {
  if (!document.hidden && Date.now() < watchUntil) refresh();
}, 10000);
setInterval(() => {
  if (!document.hidden) refresh();
}, 60000);
refresh();
