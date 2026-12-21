// profile/fetch.mjs — reads public GitHub data for the cards.
// With GITHUB_TOKEN/GH_TOKEN: the full GraphQL query (calendar, stats, languages).
// Without a token: falls back to public no-auth endpoints — the calendar comes
// from GitHub's own contributions SVG, the rest from the public REST API —
// so real data works locally too. On any failure it exits 0 and render
// falls back to sample data.

import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG = path.join(ROOT, "profile", "config.json");
const OUT_DIR = path.join(ROOT, "profile", "data");
const OUT_FILE = path.join(OUT_DIR, "github.json");

const config = JSON.parse(await readFile(CONFIG, "utf8"));
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const UA = { "User-Agent": "profile-cards", Accept: "application/vnd.github+json" };

// ---------------------------------------------------------------- helpers
function computeStreak(days) {
  let longest = { days: 0, from: null, to: null };
  let run = 0;
  let runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run += 1;
      if (run > longest.days) longest = { days: run, from: runStart, to: d.date };
    } else run = 0;
  }
  let current = { days: 0, from: null, to: null };
  let i = days.length - 1;
  // today may have no contribution yet — a streak that ended yesterday still counts
  if (i >= 0 && days[i].count === 0) i -= 1;
  const end = i;
  while (i >= 0 && days[i].count > 0) i -= 1;
  const start = i + 1;
  if (end >= start && end >= 0) current = { days: end - start + 1, from: days[start].date, to: days[end].date };
  return { current, longest };
}

function buildData({ username, days, total, stats, languages }) {
  return {
    fetchedAt: new Date().toISOString(),
    sample: false,
    username,
    calendar: { total, days },
    stats,
    languages,
    streak: computeStreak(days),
  };
}

async function saveData(data) {
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(data));
}

function toLanguages(langSizes) {
  const total = [...langSizes.values()].reduce((a, b) => a + b, 0) || 1;
  return [...langSizes.entries()]
    .map(([name, bytes]) => ({ name, bytes, pct: (bytes / total) * 100 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10);
}

// ---------------------------------------------------------------- GraphQL path
const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
    pullRequests(first: 1) { totalCount }
    issues(first: 1) { totalCount }
    followers(first: 1) { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER) {
      totalCount
      nodes {
        isPrivate
        stargazerCount
        languages(first: 20) {
          edges { size node { name } }
        }
      }
    }
  }
}
`;

async function fetchGraphQL() {
  console.log(`[fetch] Fetching public data for @${config.username} via GraphQL ...`);
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-cards",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: config.username } }),
  });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}`);
  const payload = await res.json();
  if (payload.errors) throw new Error(payload.errors.map((e) => e.message).join("; "));
  const u = payload.data.user;

  const days = [];
  for (const week of u.contributionsCollection.contributionCalendar.weeks) {
    for (const d of week.contributionDays) {
      days.push({ date: d.date.slice(0, 10), count: d.contributionCount });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const total = u.contributionsCollection.contributionCalendar.totalContributions;

  let stars = 0;
  const langSizes = new Map();
  for (const repo of u.repositories.nodes) {
    if (repo.isPrivate) continue;
    stars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      langSizes.set(name, (langSizes.get(name) || 0) + edge.size);
    }
  }

  await saveData(
    buildData({
      username: config.username,
      days,
      total,
      stats: {
        commits: total,
        prs: u.pullRequests.totalCount,
        issues: u.issues.totalCount,
        stars,
        repos: u.repositories.totalCount,
        followers: u.followers.totalCount,
      },
      languages: toLanguages(langSizes),
    })
  );
  console.log(
    `[fetch] Saved ${OUT_FILE} — ${total} contributions in the last year, ` +
      `${u.repositories.totalCount} repos, ${stars} stars.`
  );
}

// ---------------------------------------------------------------- public path
async function publicJSON(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${new URL(url).pathname} → ${res.status}`);
  return res.json();
}

async function fetchPublic(username) {
  // calendar — GitHub's own public contributions page (HTML, level per day)
  const cal = await fetch(`https://github.com/users/${username}/contributions`, { headers: UA });
  if (!cal.ok) throw new Error(`contributions calendar → ${cal.status}`);
  const html = await cal.text();

  const days = [];
  for (const m of html.matchAll(/<\w+[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*>/g)) {
    const tag = m[0];
    const level = Number(/data-level="(\d)"/.exec(tag)?.[1] ?? 0);
    const rawCount = /data-count="(\d+)"/.exec(tag)?.[1];
    days.push({ date: m[1], level, count: rawCount ? Number(rawCount) : null });
  }
  if (days.length < 300) throw new Error(`calendar parse found only ${days.length} days`);
  days.sort((a, b) => a.date.localeCompare(b.date));

  // exact yearly total from the page heading ("134 contributions in the last year")
  const tm = /([\d,]+)\s+contributions\s+in\s+the\s+last\s+year/.exec(html);
  const exactTotal = tm ? Number(tm[1].replace(/,/g, "")) : null;

  // exact per-day counts from the community API when it is reachable
  let exactCounts = null;
  try {
    const j = await publicJSON(`https://github-contributions-api.jogruber.de/v4/${username}?y=last`);
    if (Array.isArray(j?.contributions) && j.contributions.length > 0) {
      exactCounts = new Map(j.contributions.map((c) => [c.date, c.count]));
    }
  } catch {
    /* optional third-party service — level approximation covers this */
  }

  if (exactCounts) {
    for (const d of days) {
      d.count = exactCounts.has(d.date) ? exactCounts.get(d.date) : 0;
    }
    console.log("[fetch] Per-day counts: exact (community API).");
  } else {
    // no exact source: approximate counts from intensity levels, rescaled so
    // the sum matches the exact total shown on the profile page
    const APPROX = [0, 1, 3, 6, 10];
    const approxSum = days.reduce((a, d) => a + (APPROX[d.level] ?? 0), 0);
    const factor = exactTotal && approxSum > 0 ? exactTotal / approxSum : 1;
    for (const d of days) {
      d.count = d.level > 0 ? Math.max(1, Math.round((APPROX[d.level] ?? 0) * factor)) : 0;
    }
    console.log("[fetch] Per-day counts: level-based approximation, rescaled to the exact total.");
  }
  const total = days.reduce((a, d) => a + d.count, 0) || exactTotal || 0;

  // profile + repos from the public REST API
  const u = await publicJSON(`https://api.github.com/users/${username}`);
  const repos = await publicJSON(`https://api.github.com/users/${username}/repos?per_page=100&sort=pushed`);

  let stars = 0;
  const langSizes = new Map();
  for (const r of Array.isArray(repos) ? repos : []) {
    stars += r.stargazers_count ?? 0;
    if (r.fork || !r.full_name) continue;
    try {
      const langs = await publicJSON(`https://api.github.com/repos/${r.full_name}/languages`);
      for (const [name, bytes] of Object.entries(langs)) {
        langSizes.set(name, (langSizes.get(name) || 0) + bytes);
      }
    } catch (e) {
      if (String(e).includes("403")) {
        console.log("[fetch] Rate limited on /languages — using what we have.");
        break;
      }
    }
  }

  // PR / issue totals via the search API (optional — failures are fine)
  let prs = 0;
  let issues = 0;
  try {
    prs = (await publicJSON(`https://api.github.com/search/issues?q=author%3A${username}+type%3Apr&per_page=1`)).total_count || 0;
    issues = (await publicJSON(`https://api.github.com/search/issues?q=author%3A${username}+type%3Aissue&per_page=1`)).total_count || 0;
  } catch {
    /* search quota is small; skip silently */
  }

  await saveData(
    buildData({
      username,
      days,
      total,
      stats: {
        commits: total,
        prs,
        issues,
        stars,
        repos: u.public_repos ?? 0,
        followers: u.followers ?? 0,
      },
      languages: toLanguages(langSizes),
    })
  );
  console.log(
    `[fetch] Saved ${OUT_FILE} — ${total} contributions in the last year, ` +
      `${u.public_repos ?? 0} public repos, ${stars} stars, ${u.followers ?? 0} followers (no token, public endpoints).`
  );
}

// ---------------------------------------------------------------- main
if (token) {
  try {
    await fetchGraphQL();
  } catch (err) {
    console.log("[fetch] Failed:", err?.message ?? err);
  }
} else {
  console.log("[fetch] No GITHUB_TOKEN — trying public no-auth endpoints ...");
  try {
    await fetchPublic(config.username);
  } catch (err) {
    console.log(`[fetch] Public fetch failed (${err?.message ?? err}) — keeping sample data.`);
  }
}
