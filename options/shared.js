"use strict";

// Used by both the background script (see manifest.json) and the settings page.

const DEFAULTS = {
  sites: [],
  seconds: 10,
  message: "Is this really needed?",
  mode: "every", // "every" | "away"
  awayMinutes: 15,
  askOnRestore: true, // ask in tabs Firefox reopens at startup
  askOnReturn: false, // ask again when switching back to an open tab
  showStatsOnPause: false, // show today/month usage on the pause screen
  theme: "auto", // pause screen + settings: "auto" | "light" | "dark"
  size: "large", // pause screen size: "small" | "medium" | "large" | "xl"
  turnedBack: 0,
};

const SCRIPT_PREFIX = "site:"; // ids of the registered pause scripts
const activeKey = (site) => `active:${site}`;

function patternFor(site) {
  // "*.reddit.com" matches reddit.com itself and every subdomain.
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(site) ? `*://${site}/*` : `*://*.${site}/*`;
}

// Every host permission the add-on has, in one call.
async function grantedOrigins() {
  try {
    return new Set((await browser.permissions.getAll()).origins || []);
  } catch {
    return new Set(); // getAll unavailable: grantedSites asks site by site
  }
}

// Which of `sites` have their host permission. grantedOrigins() answers for
// the usual case; a site whose exact pattern isn't in it (Firefox listing it
// another way, or a broader grant) is asked about on its own, all at once.
async function grantedSites(sites, origins = grantedOrigins()) {
  const known = await origins;
  const granted = await Promise.all(
    sites.map((site) => {
      const pattern = patternFor(site);
      return known.has(pattern) || browser.permissions.contains({ origins: [pattern] });
    })
  );
  return sites.filter((_, i) => granted[i]);
}

/* ---------- usage totals ---------- */

const pad = (n) => String(n).padStart(2, "0");
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dayKey = (d) => `${monthKey(d)}-${pad(d.getDate())}`;

// Current totals from saved `stats`; ones saved on an earlier day or month
// count as zero.
function usageNow(stats) {
  const s = stats || {};
  const now = new Date();
  const today = s.day === dayKey(now) ? s : {};
  const month = s.month === monthKey(now) ? s : {};
  return {
    dayVisits: today.dayVisits || 0,
    dayMs: today.dayMs || 0,
    dayBack: today.dayBack || 0,
    monthVisits: month.monthVisits || 0,
    monthMs: month.monthMs || 0,
    monthBack: month.monthBack || 0,
  };
}
