const pages = "./dashboard.json";
const repository = "analysis-in-banach-spaces/roadmap-dashboard";
const checkpoint = `https://api.github.com/repos/${repository}/contents/snapshot.json?ref=dashboard-data`;
const cachedCheckpoint = `https://raw.githubusercontent.com/${repository}/dashboard-data/snapshot.json`;
const halfHour = 30 * 60 * 1000;

async function readSnapshot(url, key, fetcher) {
  const response = await fetcher(`${url}${url.includes("?") ? "&" : "?"}v=${key}`, {
    cache: "no-store",
    credentials: "omit",
    headers: url === checkpoint ? { Accept: "application/vnd.github.raw+json" } : {},
    signal: AbortSignal.timeout?.(15000),
  });
  if (!response.ok) throw new Error("Could not read the dashboard snapshot");
  const data = await response.json();
  if (data.schema !== 1 || !Number.isFinite(Date.parse(data.generatedAt)) ||
      !Array.isArray(data.records) || !data.records.length || !Array.isArray(data.chapters) || !data.sources) {
    throw new Error("Invalid dashboard snapshot");
  }
  return data;
}

export function newerSnapshot(current, candidate) {
  if (!current || (candidate && Date.parse(candidate.generatedAt) > Date.parse(current.generatedAt))) {
    return candidate;
  }
  return current;
}

export async function readPublication({ checkGitHub = false, now = Date.now(), fetcher = fetch } = {}) {
  const key = checkGitHub ? now : Math.floor(now / 60000);
  const read = (url) => readSnapshot(url, key, fetcher);
  let published;
  if (!checkGitHub) {
    published = await read(pages).catch(() => null);
    if (published && now - Date.parse(published.generatedAt) < halfHour) {
      return { data: published, checkedGitHub: false };
    }
  }
  try {
    const saved = await read(checkGitHub ? checkpoint : cachedCheckpoint);
    return { data: newerSnapshot(published, saved), checkedGitHub: checkGitHub };
  } catch (error) {
    if (checkGitHub) published = await read(pages);
    if (!published) throw error;
    return { data: published, checkedGitHub: false };
  }
}
