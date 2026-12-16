// profile/fetch.mjs — reads public GitHub data via the GraphQL API.
// With no GITHUB_TOKEN: prints a message and exits without an error,
// so the render step falls back to sample data.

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

if (!token) {
  console.log(
    "[fetch] No GITHUB_TOKEN found — rendering will use sample data. " +
      "Set the token (Actions provides it automatically) to get real numbers."
  );
  process.exit(0);
}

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

async function main() {
  console.log(`[fetch] Fetching public data for @${config.username} ...`);

  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-cards",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: config.username } }),
  });

  if (!res.ok) {
    console.log(`[fetch] GitHub API answered ${res.status} — keeping sample data.`);
    process.exit(0);
  }

  const payload = await res.json();
  if (payload.errors) {
    console.log("[fetch] GraphQL errors:", payload.errors.map((e) => e.message).join("; "));
    process.exit(0);
  }

  const u = payload.data.user;

  // ---- Calendar ------------------------------------------------------
  const days = [];
  for (const week of u.contributionsCollection.contributionCalendar.weeks) {
    for (const d of week.contributionDays) {
      days.push({ date: d.date.slice(0, 10), count: d.contributionCount });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const total = u.contributionsCollection.contributionCalendar.totalContributions;

  // ---- Streaks -------------------------------------------------------
  let longest = { days: 0, from: null, to: null };
  let run = 0;
  let runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run += 1;
      if (run > longest.days) longest = { days: run, from: runStart, to: d.date };
    } else {
      run = 0;
    }
  }
  let current = { days: 0, from: null, to: null };
  {
    let i = days.length - 1;
    // today may have no contribution yet — a streak that ended yesterday still counts
    if (i >= 0 && days[i].count === 0) i -= 1;
    let end = i;
    while (i >= 0 && days[i].count > 0) i -= 1;
    const start = i + 1;
    if (end >= start && end >= 0) {
      current = { days: end - start + 1, from: days[start].date, to: days[end].date };
    }
  }

  // ---- Stats ---------------------------------------------------------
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
  const langTotal = [...langSizes.values()].reduce((a, b) => a + b, 0) || 1;
  const languages = [...langSizes.entries()]
    .map(([name, bytes]) => ({ name, bytes, pct: (bytes / langTotal) * 100 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10);

  const data = {
    fetchedAt: new Date().toISOString(),
    sample: false,
    username: config.username,
    calendar: { total, days },
    stats: {
      commits: total,
      prs: u.pullRequests.totalCount,
      issues: u.issues.totalCount,
      stars,
      repos: u.repositories.totalCount,
      followers: u.followers.totalCount,
    },
    languages,
    streak: { current, longest },
  };

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(data));
  console.log(
    `[fetch] Saved ${OUT_FILE} — ${total} contributions in the last year, ` +
      `${data.stats.repos} repos, ${stars} stars.`
  );
}

main().catch((err) => {
  console.log("[fetch] Failed:", err && err.message ? err.message : err);
  process.exit(0);
});
