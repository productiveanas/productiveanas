import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || process.env.GITHUB_REPOSITORY_OWNER || 'productiveanas';
const TOKEN = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
const EXCLUDE_SUNDAY = String(process.env.EXCLUDE_SUNDAY ?? 'true').toLowerCase() !== 'false';
const OUT_PATH = path.resolve(process.env.STREAK_SVG_PATH || 'assets/streak.svg');

if (!TOKEN) {
  console.error('ERROR: GITHUB_TOKEN or GH_TOKEN is required to query GitHub GraphQL contributionsCollection.');
  process.exit(1);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'productiveanas-streak-generator',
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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(isoDate, includeYear = true) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return includeYear ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${d}`;
}

function formatRange(start, end) {
  if (!start || !end) return '—';
  if (start === end) return fmtDate(start, true);
  const sy = start.slice(0, 4);
  const ey = end.slice(0, 4);
  return sy === ey ? `${fmtDate(start, false)} – ${fmtDate(end, true)}` : `${fmtDate(start, true)} – ${fmtDate(end, true)}`;
}

async function fetchAllDays(login) {
  const meta = await gql(
    `query($login: String!) { user(login: $login) { createdAt } }`,
    { login }
  );
  const createdAt = meta?.user?.createdAt;
  if (!createdAt) throw new Error(`Could not load GitHub user ${login}`);

  const createdYear = new Date(createdAt).getUTCFullYear();
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const todayIso = now.toISOString().slice(0, 10);

  const dayMap = new Map();
  let totalContributions = 0;

  for (let yr = createdYear; yr <= currentYear; yr++) {
    const from = `${yr}-01-01T00:00:00Z`;
    const to = yr === currentYear ? `${todayIso}T23:59:59Z` : `${yr}-12-31T23:59:59Z`;
    const data = await gql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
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
    const cal = data?.user?.contributionsCollection?.contributionCalendar;
    if (!cal) continue;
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
      // Optional Sunday rest day: skip 0-contribution Sunday without breaking streak.
      continue;
    } else {
      runLen = 0;
      runStart = null;
      runEnd = null;
    }
  }

  // Current streak walks backwards from today (allowing today or a 0-contribution Sunday grace)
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
      // Today hasn't ended yet — don't break streak before day finishes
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

function buildSvg({ totalContributions, createdIso, todayIso, current, longest, excludeSunday }) {
  const totalFmt = totalContributions.toLocaleString('en-US');
  const totalRange = `${fmtDate(createdIso, true)} – Present`;
  const currentRange = current.len > 0 ? formatRange(current.start, current.end) : fmtDate(todayIso, true);
  const longestRange = longest.len > 0 ? formatRange(longest.start, longest.end) : '—';
  const note = excludeSunday ? 'Sun rest excluded' : 'Daily streak';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" role="img" aria-label="GitHub Contribution Streak: ${totalFmt} total, ${current.len} current, ${longest.len} longest">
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
    <text x="0" y="132" text-anchor="middle" class="sub">${totalRange}</text>
  </g>

  <!-- Center: Current Streak -->
  <g transform="translate(247.5, 0)">
    <circle cx="0" cy="72" r="40" fill="none" stroke="url(#ringGrad)" stroke-width="5"/>
    <path d="M0 17 C-3 24 -10 29 -10 38 A10 10 0 0 0 10 38 C10 31 6 27 4 23 C4 26 2 28 0 28 C-1 24 1 20 0 17 Z" fill="url(#flameGrad)" stroke="#0B0F19" stroke-width="1.8" transform="translate(0, -1)"/>
    <text x="0" y="83" text-anchor="middle" class="num" font-size="28" fill="#818CF8">${current.len}</text>
    <text x="0" y="138" text-anchor="middle" class="lbl" fill="#818CF8">Current Streak</text>
    <text x="0" y="159" text-anchor="middle" class="sub">${currentRange}</text>
    <text x="0" y="177" text-anchor="middle" class="sub" font-size="9.5" opacity="0.72">${note}</text>
  </g>

  <!-- Right: Longest Streak -->
  <g transform="translate(412.5, 0)">
    <text x="0" y="78" text-anchor="middle" class="num" font-size="28" fill="#F8FAFC">${longest.len}</text>
    <text x="0" y="108" text-anchor="middle" class="lbl" fill="#818CF8">Longest Streak</text>
    <text x="0" y="132" text-anchor="middle" class="sub">${longestRange}</text>
  </g>
</svg>
`;
}

async function main() {
  const { createdIso, todayIso, totalContributions, days } = await fetchAllDays(USERNAME);
  const streaks = computeStreaks(days, EXCLUDE_SUNDAY);
  const svg = buildSvg({
    totalContributions,
    createdIso,
    todayIso,
    current: streaks.current,
    longest: streaks.longest,
    excludeSunday: EXCLUDE_SUNDAY,
  });

  if (!svg.startsWith('<svg') || !svg.trimEnd().endsWith('</svg>') || svg.length < 500) {
    throw new Error('Generated SVG failed integrity validation.');
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, svg, 'utf8');
  console.log(
    `STREAK_SVG_OK user=${USERNAME} total=${totalContributions} current=${streaks.current.len} longest=${streaks.longest.len} exclude_sunday=${EXCLUDE_SUNDAY} bytes=${svg.length}`
  );
}

main().catch(err => {
  console.error('STREAK_SVG_FAILED:', err.message);
  process.exit(1);
});
