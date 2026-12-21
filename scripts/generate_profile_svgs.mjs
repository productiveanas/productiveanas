import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || process.env.GITHUB_REPOSITORY_OWNER || 'productiveanas';
const TOKEN = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
const EXCLUDE_SUNDAY = String(process.env.EXCLUDE_SUNDAY ?? 'true').toLowerCase() !== 'false';
const STREAK_OUT = path.resolve(process.env.STREAK_SVG_PATH || 'assets/streak.svg');
const OVERVIEW_OUT = path.resolve(process.env.OVERVIEW_SVG_PATH || 'assets/activity-overview.svg');

const AUTO_DISPLAY_THRESHOLDS = [
  { key: 'stars', min: 1, format: n => `★ ${n.toLocaleString('en-US')} ${n === 1 ? 'Star' : 'Stars'}`, accent: '#F59E0B' },
  { key: 'prs', min: 1, format: n => `${n.toLocaleString('en-US')} ${n === 1 ? 'PR' : 'PRs'}`, accent: '#818CF8' },
  { key: 'reviews', min: 1, format: n => `${n.toLocaleString('en-US')} ${n === 1 ? 'Review' : 'Reviews'}`, accent: '#10B981' },
  { key: 'externalRepos', min: 1, format: n => `${n.toLocaleString('en-US')} ${n === 1 ? 'External Repo' : 'External Repos'}`, accent: '#38BDF8' },
  { key: 'forks', min: 1, format: n => `${n.toLocaleString('en-US')} ${n === 1 ? 'Fork' : 'Forks'}`, accent: '#818CF8' },
  { key: 'followers', min: 25, format: n => `${n.toLocaleString('en-US')} Followers`, accent: '#10B981' },
];
const MAX_MILESTONE_PILLS = 4;

const EXCLUDED_LANGUAGES = new Set([
  'HTML',
  'CSS',
  'SCSS',
  'Shell',
  'PowerShell',
  'Dockerfile',
  'Makefile',
  'Batchfile',
  'Procfile',
  'Nix',
  'TeX',
  'MDX',
  'Rich Text Format',
  'Roff',
  'Smarty',
  'Handlebars',
  'EJS',
]);

const LANG_COLORS = {
  TypeScript: '#3178C6',
  Python: '#3572A5',
  Go: '#00ADD8',
  Rust: '#DEA584',
  Java: '#B07219',
  JavaScript: '#F1E05A',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function escXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(isoDate, includeYear = true) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return includeYear ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${d}`;
}

function formatRange(start, end) {
  if (!start || !end) return '—';
  if (start === end) return fmtDate(start, true);
  const sy = start.slice(0, 4);
  const ey = end.slice(0, 4);
  return sy === ey
    ? `${fmtDate(start, false)} – ${fmtDate(end, true)}`
    : `${fmtDate(start, true)} – ${fmtDate(end, true)}`;
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'productiveanas-profile-svg-generator',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`);
  }
  const body = await res.json();
  if (body.errors?.length) {
    throw new Error(`GraphQL errors: ${body.errors.map(e => e.message).join('; ')}`);
  }
  return body.data;
}

async function fetchAllDays(login) {
  const meta = await gql(
    `query($login: String!) {
      user(login: $login) {
        createdAt
        followers {
          totalCount
        }
        repositoriesContributedTo(contributionTypes: [COMMIT, PULL_REQUEST], includeUserRepositories: false) {
          totalCount
        }
      }
    }`,
    { login }
  );
  const createdAt = meta?.user?.createdAt;
  if (!createdAt) throw new Error(`Could not load GitHub user ${login}`);

  const followers = Number(meta?.user?.followers?.totalCount || 0);
  const externalRepos = Number(meta?.user?.repositoriesContributedTo?.totalCount || 0);

  const createdYear = new Date(createdAt).getUTCFullYear();
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const todayIso = now.toISOString().slice(0, 10);

  const dayMap = new Map();
  let totalContributions = 0;
  let prs = 0;
  let reviews = 0;

  for (let yr = createdYear; yr <= currentYear; yr++) {
    const from = `${yr}-01-01T00:00:00Z`;
    const to = yr === currentYear ? `${todayIso}T23:59:59Z` : `${yr}-12-31T23:59:59Z`;
    const data = await gql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            totalPullRequestContributions
            totalPullRequestReviewContributions
            contributionCalendar {
              totalContributions
              weeks {
                contributionDays {
                  date
                  contributionCount
                  weekday
                }
              }
            }
          }
        }
      }`,
      { login, from, to }
    );
    const col = data?.user?.contributionsCollection;
    const cal = col?.contributionCalendar;
    if (!col || !cal) continue;
    prs += Number(col.totalPullRequestContributions || 0);
    reviews += Number(col.totalPullRequestReviewContributions || 0);
    totalContributions += Number(cal.totalContributions || 0);
    for (const w of cal.weeks || []) {
      for (const d of w.contributionDays || []) {
        if (d.date <= todayIso) {
          dayMap.set(d.date, {
            date: d.date,
            count: Number(d.contributionCount || 0),
            weekday: Number(d.weekday),
          });
        }
      }
    }
  }

  const days = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const recomputedTotal = days.reduce((acc, d) => acc + d.count, 0);
  return {
    createdIso: createdAt.slice(0, 10),
    todayIso,
    totalContributions: Math.max(totalContributions, recomputedTotal),
    days,
    prs,
    reviews,
    externalRepos,
    followers,
  };
}

async function fetchRepoStats(login) {
  let cursor = null;
  let hasNext = true;
  let activeRepoCount = 0;
  let privateRepoCount = 0;
  let publicRepoCount = 0;
  let stars = 0;
  let forks = 0;
  const langBytes = new Map();

  while (hasNext) {
    const data = await gql(
      `query($login: String!, $cursor: String) {
        user(login: $login) {
          repositories(
            first: 100,
            ownerAffiliations: OWNER,
            isFork: false,
            orderBy: { field: PUSHED_AT, direction: DESC },
            after: $cursor
          ) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              name
              isArchived
              isPrivate
              stargazerCount
              forkCount
              languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
                edges {
                  size
                  node {
                    name
                    color
                  }
                }
              }
            }
          }
        }
      }`,
      { login, cursor }
    );

    const conn = data?.user?.repositories;
    if (!conn) break;

    for (const repo of conn.nodes || []) {
      stars += Number(repo.stargazerCount || 0);
      forks += Number(repo.forkCount || 0);
      if (repo.isArchived) continue;
      activeRepoCount += 1;
      if (repo.isPrivate) privateRepoCount += 1;
      else publicRepoCount += 1;

      for (const edge of repo.languages?.edges || []) {
        const name = edge?.node?.name;
        const size = Number(edge?.size || 0);
        if (!name || size <= 0 || EXCLUDED_LANGUAGES.has(name)) continue;
        const prev = langBytes.get(name) || { bytes: 0, color: LANG_COLORS[name] || edge?.node?.color || '#818CF8' };
        prev.bytes += size;
        langBytes.set(name, prev);
      }
    }

    hasNext = Boolean(conn.pageInfo?.hasNextPage && conn.pageInfo?.endCursor);
    cursor = conn.pageInfo?.endCursor || null;
  }

  const sorted = Array.from(langBytes.entries())
    .map(([name, info]) => ({ name, bytes: info.bytes, color: info.color }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 6);

  const totalBytes = sorted.reduce((acc, l) => acc + l.bytes, 0);
  // Compute rounded integer percentages summing accurately to 100 using largest remainder
  const topLanguages = sorted.map(l => {
    const rawPct = totalBytes > 0 ? (l.bytes / totalBytes) * 100 : 0;
    const basePct = totalBytes > 0 ? (l.bytes / totalBytes) * 1000 : 0; // tenths of %
    return {
      ...l,
      rawPct,
      exactTenths: basePct,
      floorTenths: Math.floor(basePct),
      frac: basePct - Math.floor(basePct),
    };
  });

  if (totalBytes > 0 && topLanguages.length > 0) {
    let rem = 1000 - topLanguages.reduce((acc, l) => acc + l.floorTenths, 0);
    const byFrac = [...topLanguages].sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < byFrac.length && rem > 0; i++) {
      byFrac[i].floorTenths += 1;
      rem -= 1;
    }
  }

  const finalizedLanguages = topLanguages.map(l => ({
    name: l.name,
    bytes: l.bytes,
    color: l.color,
    pct: totalBytes > 0 ? Number((l.floorTenths / 10).toFixed(1)) : 0,
  }));

  return {
    activeRepoCount,
    publicRepoCount,
    privateRepoCount,
    stars,
    forks,
    topLanguages: finalizedLanguages,
  };
}

function computeStreaks(days, excludeSunday) {
  let longest = { len: 0, start: null, end: null };
  let runLen = 0;
  let runStart = null;
  let runEnd = null;

  for (const d of days) {
    if (d.count > 0) {
      if (runLen === 0) runStart = d.date;
      runLen += 1;
      runEnd = d.date;
      if (runLen > longest.len) {
        longest = { len: runLen, start: runStart, end: runEnd };
      }
    } else if (excludeSunday && d.weekday === 0) {
      continue;
    } else {
      runLen = 0;
      runStart = null;
      runEnd = null;
    }
  }

  let curLen = 0;
  let curStart = null;
  let curEnd = null;
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if (d.count > 0) {
      if (curEnd === null) curEnd = d.date;
      curStart = d.date;
      curLen += 1;
    } else if (i === days.length - 1) {
      continue;
    } else if (excludeSunday && d.weekday === 0) {
      continue;
    } else {
      break;
    }
  }

  return {
    current: { len: curLen, start: curStart, end: curEnd },
    longest,
  };
}

function computeMonthly12(days, todayIso) {
  const [ty, tm] = todayIso.split('-').map(Number);
  const buckets = [];
  const lookup = new Map();

  for (let offset = 11; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(ty, tm - 1 - offset, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const label = MONTHS[dt.getUTCMonth()];
    const item = { key, label, count: 0 };
    buckets.push(item);
    lookup.set(key, item);
  }

  for (const d of days) {
    const key = d.date.slice(0, 7);
    const bucket = lookup.get(key);
    if (bucket) bucket.count += d.count;
  }

  return buckets;
}

function buildStreakSvg({ totalContributions, createdIso, todayIso, current, longest, excludeSunday }) {
  const totalFmt = totalContributions.toLocaleString('en-US');
  const totalRange = `${fmtDate(createdIso, true)} – Present`;
  const currentRange = current.len > 0 ? formatRange(current.start, current.end) : fmtDate(todayIso, true);
  const longestRange = longest.len > 0 ? formatRange(longest.start, longest.end) : '—';
  const note = excludeSunday ? 'Sun rest excluded' : 'Daily streak';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" role="img" data-total-contributions="${totalContributions}" aria-label="GitHub Contribution Streak: ${totalFmt} total, ${current.len} current, ${longest.len} longest">
  <defs>
    <style>
      .num { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-weight: 700; font-variant-numeric: tabular-nums; }
      .lbl { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-weight: 600; font-size: 13px; }
      .sub { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-weight: 400; font-size: 11px; fill: #94A3B8; }
    </style>
    <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#6366F1"/>
      <stop offset="100%" stop-color="#818CF8"/>
    </linearGradient>
    <linearGradient id="flameGrad" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#059669"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
  </defs>

  <rect x="0.75" y="0.75" width="493.5" height="193.5" rx="10" fill="#0B0F19" stroke="#1E293B" stroke-width="1.5"/>

  <line x1="165" y1="30" x2="165" y2="165" stroke="#1E293B" stroke-width="1"/>
  <line x1="330" y1="30" x2="330" y2="165" stroke="#1E293B" stroke-width="1"/>

  <!-- Left: Total Contributions -->
  <g transform="translate(82.5, 0)">
    <text x="0" y="78" text-anchor="middle" class="num" font-size="28" fill="#F8FAFC">${totalFmt}</text>
    <text x="0" y="108" text-anchor="middle" class="lbl" fill="#818CF8">Total Contributions</text>
    <text x="0" y="132" text-anchor="middle" class="sub">${escXml(totalRange)}</text>
  </g>

  <!-- Center: Current Streak -->
  <g transform="translate(247.5, 0)">
    <circle cx="0" cy="72" r="40" fill="none" stroke="url(#ringGrad)" stroke-width="5"/>
    <path d="M0 17 C-3 24 -10 29 -10 38 A10 10 0 0 0 10 38 C10 31 6 27 4 23 C4 26 2 28 0 28 C-1 24 1 20 0 17 Z" fill="url(#flameGrad)" stroke="#0B0F19" stroke-width="1.8" transform="translate(0, -1)"/>
    <text x="0" y="83" text-anchor="middle" class="num" font-size="28" fill="#818CF8">${current.len}</text>
    <text x="0" y="138" text-anchor="middle" class="lbl" fill="#818CF8">Current Streak</text>
    <text x="0" y="159" text-anchor="middle" class="sub">${escXml(currentRange)}</text>
    <text x="0" y="177" text-anchor="middle" class="sub" font-size="9.5" opacity="0.72">${escXml(note)}</text>
  </g>

  <!-- Right: Longest Streak -->
  <g transform="translate(412.5, 0)">
    <text x="0" y="78" text-anchor="middle" class="num" font-size="28" fill="#F8FAFC">${longest.len}</text>
    <text x="0" y="108" text-anchor="middle" class="lbl" fill="#818CF8">Longest Streak</text>
    <text x="0" y="132" text-anchor="middle" class="sub">${escXml(longestRange)}</text>
  </g>
</svg>
`;
}

function buildOverviewSvg({
  totalContributions,
  activeRepoCount,
  monthly12,
  topLanguages,
  milestones = {},
}) {
  const m = {
    stars: Number(milestones.stars || 0),
    prs: Number(milestones.prs || 0),
    reviews: Number(milestones.reviews || 0),
    externalRepos: Number(milestones.externalRepos || 0),
    forks: Number(milestones.forks || 0),
    followers: Number(milestones.followers || 0),
  };
  const activePills = AUTO_DISPLAY_THRESHOLDS
    .filter(rule => m[rule.key] >= rule.min)
    .slice(0, MAX_MILESTONE_PILLS)
    .map(rule => ({ key: rule.key, label: rule.format(m[rule.key]), accent: rule.accent }));

  const hasMilestones = activePills.length > 0;
  const svgHeight = hasMilestones ? 284 : 240;
  const rectHeight = svgHeight - 1.5;

  let milestoneStrip = '';
  if (hasMilestones) {
    let px = 114;
    const py = 247;
    const ph = 24;
    const pillsSvg = activePills.map(pill => {
      const pw = Math.round(Math.max(82, pill.label.length * 7.2 + 30));
      const x1 = px;
      px += pw + 10;
      return `<g data-milestone-pill="${escXml(pill.key)}" data-pill-right="${x1 + pw}">
    <rect x="${x1}" y="${py}" width="${pw}" height="${ph}" rx="12" fill="#111827" stroke="#1E293B" stroke-width="1"/>
    <circle cx="${x1 + 12}" cy="${py + ph / 2}" r="3.5" fill="${escXml(pill.accent)}"/>
    <text x="${x1 + 21}" y="${py + 15.8}" class="pill-lbl">${escXml(pill.label)}</text>
  </g>`;
    }).join('\n  ');
    milestoneStrip = `
  <!-- Auto-Appear Milestone Strip (shown only when >= 1 threshold is met) -->
  <line x1="24" y1="234" x2="826" y2="234" stroke="#1E293B" stroke-width="1"/>
  <text x="26" y="262.5" class="eyebrow">MILESTONES</text>
  ${pillsSvg}`;
  }

  const totalFmt = totalContributions.toLocaleString('en-US');
  const sum12 = monthly12.reduce((acc, m) => acc + m.count, 0);
  const peak = monthly12.reduce(
    (best, m, idx) => (m.count >= best.count ? { count: m.count, label: m.label, idx } : best),
    { count: 0, label: monthly12[monthly12.length - 1]?.label || '—', idx: 11 }
  );
  const maxVal = Math.max(peak.count, 10);

  // Left chart coordinate box
  const chartX = 36;
  const chartY = 82;
  const chartW = 432;
  const chartH = 98;
  const stepX = chartW / (monthly12.length - 1);

  const pts = monthly12.map((m, i) => {
    const x = chartX + i * stepX;
    const y = chartY + chartH - (m.count / maxVal) * (chartH - 10);
    return { ...m, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`)
    .join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x},${chartY + chartH} L${pts[0].x},${chartY + chartH} Z`;
  const peakPt = pts[peak.idx] || pts[pts.length - 1];

  const gridLines = [0, 0.5, 1]
    .map(frac => {
      const gy = Number((chartY + chartH - frac * (chartH - 10)).toFixed(1));
      const label = Math.round(frac * maxVal);
      return `<line x1="${chartX}" y1="${gy}" x2="${chartX + chartW}" y2="${gy}" stroke="#1E293B" stroke-width="1" ${frac === 0 ? '' : 'stroke-dasharray="3 4"'}/>
    <text x="${chartX - 6}" y="${gy + 3.5}" text-anchor="end" class="axis">${label}</text>`;
    })
    .join('\n    ');

  const monthLabels = pts
    .map((p, i) => {
      const show = i % 2 === 0 || i === pts.length - 1;
      if (!show) return '';
      return `<text x="${p.x}" y="${chartY + chartH + 17}" text-anchor="middle" class="axis">${escXml(p.label)}</text>`;
    })
    .filter(Boolean)
    .join('\n    ');

  // Right languages stacked bar + 2x3 legend
  const barX = 516;
  const barY = 98;
  const barW = 304;
  const barH = 14;
  let curX = barX;
  const barRects = topLanguages.length
    ? topLanguages
        .map((l, idx) => {
          const w =
            idx === topLanguages.length - 1
              ? Math.max(0, barX + barW - curX)
              : Math.max(0, Number(((l.pct / 100) * barW).toFixed(2)));
          const rect = `<rect x="${curX.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="${escXml(l.color)}"/>`;
          curX += w;
          return rect;
        })
        .join('\n      ')
    : `<rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" fill="#334155"/>`;

  const legendItems = topLanguages.length
    ? topLanguages
        .map((l, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const lx = 516 + col * 156;
          const ly = 136 + row * 24;
          return `<g transform="translate(${lx}, ${ly})">
      <circle cx="5" cy="-4" r="4.5" fill="${escXml(l.color)}"/>
      <text x="15" y="0" class="lang-name">${escXml(l.name)}</text>
      <text x="142" y="0" text-anchor="end" class="lang-pct">${l.pct.toFixed(1)}%</text>
    </g>`;
        })
        .join('\n    ')
    : `<text x="516" y="144" class="sub">No language data available</text>`;

  const peakAnchor = peakPt.x > chartX + chartW - 36 ? 'end' : peakPt.x < chartX + 36 ? 'start' : 'middle';
  const peakLabelX = peakAnchor === 'end' ? peakPt.x - 10 : peakAnchor === 'start' ? peakPt.x + 10 : peakPt.x;
  const peakLabelY = peakAnchor === 'middle' ? Math.max(chartY + 8, peakPt.y - 10) : Math.max(chartY + 8, peakPt.y - 4);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="${svgHeight}" viewBox="0 0 850 ${svgHeight}" role="img" data-total-contributions="${totalContributions}" data-stars="${m.stars}" data-prs="${m.prs}" data-reviews="${m.reviews}" data-external-repos="${m.externalRepos}" data-forks="${m.forks}" data-followers="${m.followers}" aria-label="GitHub Activity Overview: ${totalFmt} total contributions across ${activeRepoCount} active repositories">
  <defs>
    <style>
      .eyebrow { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; fill: #94A3B8; }
      .headline { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 13px; font-weight: 600; fill: #E2E8F0; font-variant-numeric: tabular-nums; }
      .section { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 12.5px; font-weight: 700; fill: #F8FAFC; }
      .sub { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; font-weight: 400; fill: #94A3B8; font-variant-numeric: tabular-nums; }
      .axis { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10px; fill: #64748B; font-variant-numeric: tabular-nums; }
      .lang-name { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 12px; font-weight: 600; fill: #E2E8F0; }
      .lang-pct { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; font-weight: 600; fill: #94A3B8; font-variant-numeric: tabular-nums; }
      .pill-lbl { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 600; fill: #E2E8F0; font-variant-numeric: tabular-nums; }
      .foot { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10px; fill: #64748B; }
    </style>
    <linearGradient id="areaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#6366F1" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#6366F1" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="strokeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#6366F1"/>
      <stop offset="100%" stop-color="#818CF8"/>
    </linearGradient>
    <clipPath id="langBarClip">
      <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="7"/>
    </clipPath>
  </defs>

  <rect x="0.75" y="0.75" width="848.5" height="${rectHeight}" rx="12" fill="#0B0F19" stroke="#1E293B" stroke-width="1.5"/>

  <!-- Header Strip -->
  <circle cx="32" cy="28" r="4.5" fill="#10B981"/>
  <text x="45" y="32" class="eyebrow">GITHUB ACTIVITY OVERVIEW</text>
  <text x="820" y="32" text-anchor="end" class="headline"><tspan fill="#F8FAFC">${totalFmt}</tspan> <tspan fill="#94A3B8" font-weight="500">Total Contributions</tspan>  <tspan fill="#334155">·</tspan>  <tspan fill="#10B981">${activeRepoCount}</tspan> <tspan fill="#94A3B8" font-weight="500">Active Repos</tspan></text>
  <line x1="24" y1="47" x2="826" y2="47" stroke="#1E293B" stroke-width="1"/>

  <!-- Vertical Divider -->
  <line x1="492" y1="62" x2="492" y2="216" stroke="#1E293B" stroke-width="1"/>

  <!-- Left Panel: 12-Month Contribution Trend -->
  <text x="26" y="69" class="section">12-Month Contribution Trend</text>
  <text x="468" y="69" text-anchor="end" class="sub">${sum12.toLocaleString('en-US')} in 12m · Peak ${escXml(peak.label)} (${peak.count})</text>
  ${gridLines}
  <path d="${areaPath}" fill="url(#areaGrad)"/>
  <path d="${linePath}" fill="none" stroke="url(#strokeGrad)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
  <circle cx="${peakPt.x}" cy="${peakPt.y}" r="5.5" fill="#10B981" stroke="#0B0F19" stroke-width="2"/>
  <text x="${peakLabelX}" y="${peakLabelY}" text-anchor="${peakAnchor}" class="axis" style="fill:#10B981;font-weight:700;">${peak.count}</text>
  ${monthLabels}

  <!-- Right Panel: Top Languages -->
  <text x="516" y="69" class="section">Top Languages</text>
  <text x="820" y="69" text-anchor="end" class="sub">Owned Active Repos</text>
  <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="7" fill="#1E293B"/>
  <g clip-path="url(#langBarClip)">
    ${barRects}
  </g>
  ${legendItems}
  <text x="516" y="216" class="foot">Synced daily via GitHub GraphQL</text>${milestoneStrip}
</svg>
`;
}

function runMilestoneTests() {
  const sampleMonthly = MONTHS.map((label, i) => ({
    key: `2026-${String(i + 1).padStart(2, '0')}`,
    label,
    count: (i + 1) * 10,
  }));
  const sampleLangs = [
    { name: 'JavaScript', bytes: 600, color: '#F1E05A', pct: 60.0 },
    { name: 'Python', bytes: 200, color: '#3572A5', pct: 20.0 },
    { name: 'Go', bytes: 200, color: '#00ADD8', pct: 20.0 },
  ];

  // Case A: Below thresholds (0s everywhere)
  const svgZero = buildOverviewSvg({
    totalContributions: 320,
    activeRepoCount: 40,
    monthly12: sampleMonthly,
    topLanguages: sampleLangs,
    milestones: { stars: 0, prs: 0, reviews: 0, externalRepos: 0, forks: 0, followers: 12 },
  });
  validateSvg(svgZero, 320, 'test-zero');
  if (!svgZero.includes('height="240"') || svgZero.includes('data-milestone-pill=')) {
    throw new Error('Case A failed: expected compact height=240 with zero milestone pills.');
  }
  if (/0 Stars|0 PRs|0 Reviews|0 External Repos|0 Forks|Followers</.test(svgZero)) {
    throw new Error('Case A failed: zero-value clutter leaked into SVG.');
  }
  if (!svgZero.includes('data-followers="12"')) {
    throw new Error('Case A failed: raw data-followers attribute missing.');
  }

  // Case B: Above thresholds (6 metrics qualify -> cap at 4 in priority order)
  const svgFull = buildOverviewSvg({
    totalContributions: 320,
    activeRepoCount: 40,
    monthly12: sampleMonthly,
    topLanguages: sampleLangs,
    milestones: { stars: 14, prs: 28, reviews: 9, externalRepos: 5, forks: 6, followers: 42 },
  });
  validateSvg(svgFull, 320, 'test-full');
  if (!svgFull.includes('height="284"')) {
    throw new Error('Case B failed: expected expanded height=284.');
  }
  const pills = Array.from(svgFull.matchAll(/data-milestone-pill="([^"]+)" data-pill-right="(\d+)"/g));
  const keys = pills.map(p => p[1]).join(',');
  if (keys !== 'stars,prs,reviews,externalRepos') {
    throw new Error(`Case B failed: unexpected pill order/cap (${keys}).`);
  }
  const maxRight = Math.max(...pills.map(p => Number(p[2])));
  if (maxRight > 826) {
    throw new Error(`Case B failed: pill strip overflowed card (maxRight=${maxRight} > 826).`);
  }
  console.log(`TEST_MILESTONES_PASSED caseA=height:240,pills:0 caseB=height:284,pills:${pills.length},keys:[${keys}],maxRight:${maxRight}/826`);
}

function validateSvg(svg, expectedTotal, label) {
  const trimmed = svg.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>') || trimmed.length < 800) {
    throw new Error(`${label} failed integrity validation (len=${trimmed.length}).`);
  }
  const match = trimmed.match(/data-total-contributions="(\d+)"/);
  if (!match || Number(match[1]) !== expectedTotal) {
    throw new Error(`${label} total-contributions mismatch (got=${match?.[1]}, expected=${expectedTotal}).`);
  }
}

async function main() {
  if (process.argv.includes('--test-milestones')) {
    runMilestoneTests();
    return;
  }
  if (!TOKEN) {
    console.error('ERROR: GITHUB_TOKEN or GH_TOKEN is required to query GitHub GraphQL.');
    process.exit(1);
  }

  const [{ createdIso, todayIso, totalContributions, days, prs, reviews, externalRepos, followers }, repoStats] = await Promise.all([
    fetchAllDays(USERNAME),
    fetchRepoStats(USERNAME),
  ]);

  const milestones = {
    stars: repoStats.stars,
    prs,
    reviews,
    externalRepos,
    forks: repoStats.forks,
    followers,
  };
  const pillsShown = AUTO_DISPLAY_THRESHOLDS.filter(t => milestones[t.key] >= t.min).slice(0, MAX_MILESTONE_PILLS).length;

  const streaks = computeStreaks(days, EXCLUDE_SUNDAY);
  const monthly12 = computeMonthly12(days, todayIso);

  const streakSvg = buildStreakSvg({
    totalContributions,
    createdIso,
    todayIso,
    current: streaks.current,
    longest: streaks.longest,
    excludeSunday: EXCLUDE_SUNDAY,
  });

  const overviewSvg = buildOverviewSvg({
    totalContributions,
    activeRepoCount: repoStats.activeRepoCount,
    monthly12,
    topLanguages: repoStats.topLanguages,
    milestones,
  });

  validateSvg(streakSvg, totalContributions, 'assets/streak.svg');
  validateSvg(overviewSvg, totalContributions, 'assets/activity-overview.svg');

  fs.mkdirSync(path.dirname(STREAK_OUT), { recursive: true });
  fs.mkdirSync(path.dirname(OVERVIEW_OUT), { recursive: true });
  fs.writeFileSync(STREAK_OUT, streakSvg, 'utf8');
  fs.writeFileSync(OVERVIEW_OUT, overviewSvg, 'utf8');

  const langSummary = repoStats.topLanguages.map(l => `${l.name}:${l.pct}%`).join(',');
  console.log(
    `PROFILE_SVGS_OK user=${USERNAME} total=${totalContributions} current=${streaks.current.len} longest=${streaks.longest.len} active_repos=${repoStats.activeRepoCount} public=${repoStats.publicRepoCount} private=${repoStats.privateRepoCount} stars=${milestones.stars} prs=${milestones.prs} reviews=${milestones.reviews} external_repos=${milestones.externalRepos} forks=${milestones.forks} followers=${milestones.followers} pills_shown=${pillsShown} langs=[${langSummary}] streak_bytes=${streakSvg.length} overview_bytes=${overviewSvg.length}`
  );
}

main().catch(err => {
  console.error('PROFILE_SVGS_FAILED:', err.message);
  process.exit(1);
});
