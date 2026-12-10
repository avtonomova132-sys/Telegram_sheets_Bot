const fs = require('fs');
const path = require('path');
const { extractRoles } = require('./helperRoles');

const CONFIG_PATH = path.join(__dirname, 'tabs-config.json');
const TAGS_PATH = path.join(__dirname, 'community-tags.json');

function loadConfig() {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  // Tabs of programs Elena marked "hosts needed" (programRules.js) once the tab was found.
  try {
    const have = new Set(config.tabs.map((t) => String(t.gid)));
    for (const t of require('./programRules').dynamicTabs()) {
      if (have.has(t.gid)) continue;
      have.add(t.gid);
      config.tabs.push(t);
    }
  } catch {
    /* rules file unreadable - static tabs only */
  }
  return config;
}

// Per Elena: more than 5 @mentions in one Telegram message can fail to
// notify some of the people tagged, so this hard-caps at 5 regardless of
// how many entries end up in community-tags.json — the file itself is
// the actual editable "who gets tagged" list (she edits it directly, no
// code change needed), this is just a safety ceiling on top of it.
const MAX_COMMUNITY_TAGS = 5;

// 2026-11-01 (Elena): the closing @-line of the old-format messages ("NEEDED 1
// HOST", /check, /weekly, 2-day reminder, daily diff) no longer comes from the
// fixed community-tags.json list (it tagged five people regardless of the real
// roster). It is the CURRENT list of ACTIVE hosts (hostsStore: /hosts) - so
// hosts on pause / on hold, removed ones, and everyone added since are handled
// the same way as in the cards. community-tags.json is only a fallback if the
// store cannot be read at all.
function loadCommunityTags() {
  try {
    const active = require('./hostsStore').hosts.tags();
    if (Array.isArray(active)) return active;
  } catch {
    /* fall through to the file */
  }
  try {
    const tags = JSON.parse(fs.readFileSync(TAGS_PATH, 'utf8'));
    return tags.slice(0, MAX_COMMUNITY_TAGS);
  } catch {
    return [];
  }
}

// Most entries in community-tags.json are a real "@username" (clickable,
// notifies the person), but some volunteers only have a display name on
// file (no Telegram username) — "@" still goes in front of those for a
// visually consistent list, even though a name with a space in it can
// never actually be a clickable Telegram mention.
// The card button «Open the sheet» must open the session's tab AND its row (not just the top of the tab):
// `<tab link>&range=A<row>` — the same form the Tuesday summary uses (cardButtons.js: eventLink).
// Update 2026-12-05: the range is the session's HOST cell (column with the header «Host», e.g. J163), so the
// host lands right where the name goes; without a known Host column it falls back to column A of the row.
function colLetters(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
function sessionRowLink(e) {
  if (!e || !e.tabUrl) return null;
  if (!e.row) return e.tabUrl;
  const col = Number.isInteger(e.hostCol) && e.hostCol >= 0 ? colLetters(e.hostCol) : 'A';
  return `${e.tabUrl}&range=${col}${e.row}`;
}

function formatCommunityTag(tag) {
  return tag.startsWith('@') ? tag : `@${tag}`;
}

// Telegram notifies at most 5 @-mentions per message (the 6th and later get
// nothing). So a tag line holds the first 5 people in the main message, and the
// rest go in follow-up messages of 5, each with a short note (never bare tags),
// sent as replies to the main message in the same "send to group" action.
const TAGS_PER_MESSAGE = 5;
// Friendly line before the tags in the header (Announce, Monday reminder, 24h).
const THANKS_HELP_LINES = 'Thank you so much for your help! 🙏🌸\nОгромное спасибо за вашу помощь! 🙏🌸';
const EXTRA_TAGS_NOTE = '👆 Пожалуйста, отметьтесь выше / Please mark above 🙏';

// First message's tags (main message), order unchanged.
const mainTags = (tags) => (tags || []).slice(0, TAGS_PER_MESSAGE);

// Did the built text end with the main tag line? (Only then the follow-ups apply:
// an all-clear message carries no tags at all.)
const tagLineIsLast = (text, tags) =>
  (tags || []).length > TAGS_PER_MESSAGE && String(text).trimEnd().endsWith(mainTags(tags).map((t) => escapeHtml(formatCommunityTag(t))).join(' '));

// Announce / Monday reminder / 24h: AFTER the cards one separate last message -
// the thanks lines and the tags that did not fit in the header (6th..10th; just
// the thanks when there are none) - then, for the 11th tag on, further messages
// of 5 (replies to the header, the short "please mark above" note, no thanks).
// Returns [{ text, reply }] in sending order.
function tagFollowUps(tags) {
  const rest = (tags || []).slice(TAGS_PER_MESSAGE);
  const show = (list) => list.map((t) => escapeHtml(formatCommunityTag(t))).join(' ');
  const out = [{ text: rest.length > 0 ? `${THANKS_HELP_LINES}\n\n${show(rest.slice(0, TAGS_PER_MESSAGE))}` : THANKS_HELP_LINES, reply: false }];
  for (let i = TAGS_PER_MESSAGE; i < rest.length; i += TAGS_PER_MESSAGE) {
    out.push({ text: `${EXTRA_TAGS_NOTE}\n\n${show(rest.slice(i, i + TAGS_PER_MESSAGE))}`, reply: true });
  }
  return out;
}

// Texts (HTML) of the follow-up messages: groups of 5 from the 6th tag on.
function extraTagMessages(tags) {
  const rest = (tags || []).slice(TAGS_PER_MESSAGE);
  const out = [];
  for (let i = 0; i < rest.length; i += TAGS_PER_MESSAGE) {
    out.push(`${EXTRA_TAGS_NOTE}\n\n${rest.slice(i, i + TAGS_PER_MESSAGE).map((t) => escapeHtml(formatCommunityTag(t))).join(' ')}`);
  }
  return out;
}

function csvUrl(spreadsheetId, gid) {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
}

// Minimal RFC4180 CSV parser — handles quoted fields with embedded commas,
// newlines and doubled "" escapes, which plain split(',') can't survive
// (session titles and header notes in this sheet contain both).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r') {
      // skip, newline is handled below
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalize(cell) {
  return (cell || '').replace(/\s+/g, ' ').trim();
}

async function fetchWithTimeout(url, ms, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// A handful of tabs (e.g. the one Elena calls "DCC & GBOCS") aren't one
// program — they're several unrelated recurring programs stacked on the same
// physical sheet (Pramana, then a completely different Zoom series, then
// another), each introduced by its own single-cell title row followed by its
// own "ZOOM LINK'S:" / Host header block. Returns the row's text if it's
// exactly one non-empty cell AND looks like a real program title rather than
// a same-program divider like "January 2026" or "DAY 1" (both short, and
// neither introduces a genuinely different program).
function singleNonEmptyCellText(row) {
  let found = null;
  for (let c = 0; c < row.length; c++) {
    const v = normalize(row[c]);
    if (v) {
      if (found !== null) return null;
      found = v;
    }
  }
  return found;
}

function looksLikeProgramTitle(text) {
  if (!text || text.length < 15) return false;
  if (/^(day|group)\s*\d+/i.test(text)) return false;
  if (/^[A-Za-z]+\.?\s+\d{4}$/.test(text)) return false;
  if (/^(zoom link|recording folders?)/i.test(text)) return false;
  return true;
}

// Elena: some programs carry a standing note (in the same preamble spot as a
// title, or occasionally right in a session's own title/note cell) saying a
// WVP host isn't needed for these sessions at all — e.g. "no need host from
// WVP, only REC and INT". Matched loosely by meaning, not one fixed wording,
// since different tabs phrase this differently. Two jobs: (1) a row that
// matches this is a NOTE, never a program title — without this exclusion a
// note long enough to pass looksLikeProgramTitle (this one is) could itself
// get mistaken for a new program's title and clobber programLabel with the
// note text; (2) findHeaderSegments below also uses it to remember the
// note's own text and attach it to every event under that program (see
// hostNotRequiredNote), so those sessions stop being treated as needing a
// host anywhere instead of inventing a separate "co-host"-style concept.
const NO_HOST_NEEDED_PATTERNS = [
  /no\s+need\s+(?:for\s+)?(?:a\s+)?host/i,
  /no\s+host\s+(?:needed|required)/i,
  /host\s+(?:is\s+)?not\s+(?:needed|required)/i,
  /without\s+(?:a\s+)?host/i,
];

function looksLikeNoHostNeededNote(text) {
  return NO_HOST_NEEDED_PATTERNS.some((re) => re.test(text));
}

function findNoHostNeededNote(row) {
  for (const cell of row) {
    const v = normalize(cell);
    if (v && looksLikeNoHostNeededNote(v)) return v;
  }
  return null;
}

// A length/pattern check alone isn't enough: rows that hold just one
// language track's "Recorder & BK" name (e.g. "My Lan @MyLan0608", "Rocio
// Diaz @LaChioDiaz") also end up as the sole non-empty cell whenever every
// other language column is blank for that session — and those names, and
// even decorative one-off remarks ("Yeiii Evgeny speaks German!!"), are
// often 15+ characters too. A loose "zoom link somewhere in the next N
// rows" check still caught these on live data, because tabs that repeat
// their header block monthly also reprint the SAME "ZOOM LINK'S:" every
// month — so a stray name dozens of rows before an unrelated month's
// reprint would coincidentally satisfy "nearby". What genuinely
// distinguishes a new program's title is that the very next non-blank row
// after it IS "ZOOM LINK'S:" — nothing else legitimately sits between a
// real title and its own link, with exactly ONE known exception: a "no
// host needed"-style note (see findNoHostNeededNote), as found on ACI |
// V Houses under "Six Flavors of Emptiness (Mahamudra) with Sarahni
// Stumpf**". A bounded tolerance that let ANY non-blank row through (tried
// first, see git history) reopened the exact false-positive this was
// built to prevent — "My Lan @MyLan0608", "Rocio Diaz @LaChioDiaz" and
// "Yeiii Evgeny speaks German!!" all sit within a few rows of SOME
// month's zoom-link reprint on Xuanzang's Tower and got mistaken for new
// program titles, corrupting the /weekly breakdown with people's names.
// Skipping specifically past a no-host-needed note (and nothing else)
// keeps the original protection intact for every other case.
function hasNearbyZoomLink(rows, fromIndex, window = 15) {
  const end = Math.min(rows.length, fromIndex + window);
  for (let r = fromIndex; r < end; r++) {
    const row = rows[r];
    const isBlank = !row.some((cell) => normalize(cell).length > 0);
    if (isBlank) continue;
    if (row.some((cell) => /zoom link/i.test(normalize(cell)))) return true;
    if (findNoHostNeededNote(row)) continue;
    return false;
  }
  return false;
}

// Trailing "(Month DD[-DD], YYYY)"-style date range, already shown elsewhere
// in the message — trimmed off a detected title for a cleaner display name.
function cleanProgramLabel(text) {
  return normalize(text).replace(/\s*\([^)]*\)\s*$/, '').trim();
}

// Each program tab has its own quirky, hand-edited header block, AND most
// tabs repeat that header block once per month as the sheet grows (a fresh
// "Data / AZ / MSK / Host / Co-Host / ..." row every ~50 rows). A version of
// this parser that only looked at the LAST such row — and started reading
// data right after it — silently dropped every earlier month's events,
// which is how a whole week of real August sessions went missing. So we
// find every row with an exact "Host" cell and treat each one as the start
// of its own segment, running until the next "Host" row (or EOF). Columns
// are re-detected per segment since a hand-edited sheet can't be trusted to
// keep the exact same layout in every monthly block.
//
// Segments also carry a `programLabel`: the configured tab name until (if
// ever) a genuinely different program title is detected further down the
// same sheet — from that point on, segments use the newly detected title
// instead, so multi-program tabs stop mislabeling every event under
// whichever program happened to be configured for that gid. This applies
// from the very FIRST detected title too, not just a second one — a tab
// whose real first program was inserted after tabs-config.json was written
// (as happened on ACI | V Houses: "Six Flavors of Emptiness... with Sarahni
// Stumpf" got added above what used to be the top of the sheet) otherwise
// keeps showing the stale configured name for every event under that first
// title, which is exactly the bare-tab-name bug this whole mechanism exists
// to prevent.
// Every program tab we've checked ends its real schedule with an archive
// table — "Materials" / "YT Links" / "Playlist" followed by "Class 1", "Class
// 2", ... rows of past-recording links — reusing the exact same columns as
// the live schedule above it. Those "Class N" rows have no time of their own
// (so they'd normally be filtered out anyway), but the language-link cell
// that happens to land in the Host column position ends up looking like a
// non-empty "host" — a plain YouTube URL. Once flagged, nothing from this
// row to the end of the segment is treated as schedule data.
function isMaterialsBoundaryRow(row) {
  return row.some((cell) => normalize(cell).toLowerCase() === 'materials');
}

function findHeaderSegments(rows, fallbackLabel) {
  const headerRowIndices = [];
  const labelAtHeaderRow = [];
  const noHostNoteAtHeaderRow = [];
  let currentLabel = fallbackLabel;
  let currentNoHostNote = null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];

    // No materials-block gating here (on purpose): a legitimate new
    // program's title routinely appears right after the PREVIOUS program's
    // trailing Materials archive, before any new "Host" row — gating this
    // on "have we crossed a Materials row" suppressed real titles (Armenia
    // Retreat, several ACI parts) that immediately follow one. The strict
    // hasNearbyZoomLink check above is what actually keeps this safe: a
    // Materials-block row is either multi-cell or too short to ever pass
    // it, materials-boundary exclusion for event ROWS is handled entirely
    // separately below (per-segment endRowIndex clamping).
    const titleText = singleNonEmptyCellText(row);
    // ANY standalone single-cell row marks the start of a new sub-section
    // — even one too short to become a new programLabel (looksLikeProgramTitle's
    // length gate) — and should not silently let a "no host needed" note
    // from whatever came before it leak forward. On ACI | V Houses, "no
    // need host from WVP, only REC and INT" sits right after the "Six
    // Flavors of Emptiness..." title (whose own segment turns out to have
    // no real event rows at all), but "Morning Group" — one row later,
    // too short to relabel the program — starts a genuinely separate,
    // real WVP host-tracking block (Elena confirmed directly: Sep 11's
    // empty Host cell there is a real open slot, not "no host needed").
    // Without this reset, Morning Group would be the very first segment
    // header encountered after the note and would silently inherit it.
    // A note found on THIS SAME row (below) re-sets it immediately after,
    // so the note's own row is unaffected.
    if (titleText) currentNoHostNote = null;
    if (
      titleText &&
      looksLikeProgramTitle(titleText) &&
      !looksLikeNoHostNeededNote(titleText) &&
      !/^\s*please note\b/i.test(titleText) && // the volunteers' note is never a program name

      hasNearbyZoomLink(rows, r + 1)
    ) {
      const cleaned = cleanProgramLabel(titleText);
      if (cleaned !== currentLabel) {
        currentLabel = cleaned;
      }
    }

    const note = findNoHostNeededNote(row);
    if (note) currentNoHostNote = note;

    let localHostCol = -1;
    for (let c = 0; c < row.length; c++) {
      if (normalize(row[c]).toLowerCase() === 'host') {
        localHostCol = c;
        break;
      }
    }
    if (localHostCol === -1) continue;

    headerRowIndices.push(r);
    labelAtHeaderRow.push(currentLabel);
    noHostNoteAtHeaderRow.push(currentNoHostNote);
  }
  if (headerRowIndices.length === 0) return [];

  return headerRowIndices.map((headerRowIndex, i) => {
    const row = rows[headerRowIndex];
    let hostCol = -1;
    let coHostCol = -1;
    let azCol = -1;
    let mskCol = -1;
    for (let c = 0; c < row.length; c++) {
      const v = normalize(row[c]).toLowerCase();
      if (hostCol === -1 && v === 'host') hostCol = c;
      if (coHostCol === -1 && (v === 'co-host' || v === 'cohost')) coHostCol = c;
      if (azCol === -1 && v.includes('az') && (v.includes('utc-7') || v.includes('mst'))) azCol = c;
      if (mskCol === -1 && v.includes('msk')) mskCol = c;
    }
    const resolvedAzCol = azCol === -1 ? 2 : azCol;
    let endRowIndex = i + 1 < headerRowIndices.length ? headerRowIndices[i + 1] : rows.length;
    for (let r = headerRowIndex + 1; r < endRowIndex; r++) {
      if (isMaterialsBoundaryRow(rows[r])) {
        endRowIndex = r;
        break;
      }
    }

    return {
      headerRowIndex,
      endRowIndex,
      dateCol: 1,
      titleCol: hostCol - 1,
      hostCol,
      coHostCol,
      azCol: resolvedAzCol,
      azEndCol: resolvedAzCol + 2,
      mskCol: mskCol === -1 ? 5 : mskCol,
      programLabel: labelAtHeaderRow[i],
      hostNotRequiredNote: noHostNoteAtHeaderRow[i],
    };
  });
}

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// RULE (Elena, 2026-10-12): the date of a session comes ONLY from the "Data"
// column; the date in brackets at the end of a title — "(Mon DD, YYYY)" — is
// NEVER used to compute it, because titles go stale (ACI 18 sessions carried
// "(Oct 18, 2026)" while the sheet put them on Oct 25 and the Announce listed
// them a week early). The title date is still read (parseDateFromText) but only
// to CROSS-CHECK: a disagreement is recorded on the event as a "doubt" (see
// parseTabEvents / describeDoubt) so the Announce can ask for a human look.
// parseDateFromText reads "Mon DD, YYYY" / "DD Mon YYYY" with an explicit year.
function parseDateFromText(text) {
  if (!text) return null;
  const clean = text.replace(/\s+/g, ' ').trim();

  let m = clean.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s*(\d{4})/);
  if (m) {
    const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mon !== undefined) return new Date(Date.UTC(Number(m[3]), mon, Number(m[2])));
  }

  m = clean.match(/(\d{1,2})\s+([A-Za-z]{3,9})\.?\s*,?\s*(\d{4})/);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon !== undefined) return new Date(Date.UTC(Number(m[3]), mon, Number(m[1])));
  }

  return null;
}

const WEEKDAY_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// Reads the date out of a "Data" cell. Besides the explicit-year forms it
// copes with cells that have NO year ("Thu, 24 September", "DAY 1 FEB 19
// (Thursday)"): the year is inferred from the weekday name when there is one
// (the only year within ±1 of `baseYear` in which that day-of-month falls on
// that weekday), otherwise `baseYear` is assumed (yearGuessed). Returns
// { date, weekdayConflict, yearGuessed } or null when no date can be read.
function parseDataCellDate(text, baseYear) {
  if (!text) return null;
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const wd = clean.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i);
  const weekday = wd ? WEEKDAY_TOKENS.indexOf(wd[1].toLowerCase()) : -1;

  const explicit = parseDateFromText(clean);
  if (explicit) {
    return { date: explicit, weekdayConflict: weekday >= 0 && explicit.getUTCDay() !== weekday, yearGuessed: false };
  }

  const candidates = [];
  const addCandidate = (day, monthWord) => {
    const mon = MONTHS[monthWord.slice(0, 3).toLowerCase()];
    if (mon !== undefined && day >= 1 && day <= 31 && !candidates.some((c) => c.mon === mon && c.day === day)) candidates.push({ day, mon });
  };
  for (const m of clean.matchAll(/(\d{1,2})\s+([A-Za-z]{3,9})\b/g)) addCandidate(Number(m[1]), m[2]);
  for (const m of clean.matchAll(/([A-Za-z]{3,9})\.?\s+(\d{1,2})\b/g)) addCandidate(Number(m[2]), m[1]);
  if (candidates.length === 0) return null;

  const years = [baseYear, baseYear + 1, baseYear - 1];
  if (weekday >= 0) {
    for (const c of candidates) {
      for (const y of years) {
        const d = new Date(Date.UTC(y, c.mon, c.day));
        if (d.getUTCMonth() === c.mon && d.getUTCDay() === weekday) return { date: d, weekdayConflict: false, yearGuessed: false };
      }
    }
  }
  const c = candidates[0];
  return { date: new Date(Date.UTC(baseYear, c.mon, c.day)), weekdayConflict: weekday >= 0, yearGuessed: weekday < 0 };
}

// Returns minutes-since-midnight, tolerant of "06:30", "7:30 AM" and
// "14 May, 16:30" (date prefix is simply ignored by the regex).
// A whole session time in ONE cell: «8 Dec, 04:00 AM - 06:00 AM» (the ACI 9 block of Tim's tab, Dec 2026)
// instead of start / «-» / end in three cells. The cell carries its own ARIZONA date.
const ONE_CELL_AZ_RE = /^\s*(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{1,2}:\d{2}\s*(?:[AaPp][Mm])?)\s*[-–—]\s*(\d{1,2}:\d{2}\s*(?:[AaPp][Mm])?)\s*$/;
const ONE_CELL_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const CANCELLED_TITLE_RE = /^\s*cancell?ed\s*$/i;

// → { start, end, date } or null. The year is the one that puts the date closest to `nearDate`
// (the row's Data cell), so a New Year's night does not jump a year.
function parseOneCellAz(text, nearDate) {
  const m = String(text || '').match(ONE_CELL_AZ_RE);
  if (!m) return null;
  const month = ONE_CELL_MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
  const start = parseTimeToMinutes(m[3]);
  const end = parseTimeToMinutes(m[4]);
  if (month < 0 || start === null || end === null) return null;
  const ref = nearDate || new Date();
  let date = null;
  for (const y of [ref.getUTCFullYear() - 1, ref.getUTCFullYear(), ref.getUTCFullYear() + 1]) {
    const d = new Date(Date.UTC(y, month, Number(m[1])));
    if (!date || Math.abs(d - ref) < Math.abs(date - ref)) date = d;
  }
  return { start, end, date };
}

// The block of such rows has its own title in two cells («ACI 9:» | «The Ethical Life with …») which the
// program-label detection does not see (it would keep the label of the previous program on the tab).
function blockTitleAbove(rows, headerRowIndex) {
  for (let k = headerRowIndex - 1; k >= 0 && k >= headerRowIndex - 12; k--) {
    const cells = (rows[k] || []).map((c) => String(c || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    const i = cells.findIndex((c) => /^ACI\s*\d+\s*:$/i.test(c));
    if (i >= 0 && cells[i + 1]) return `${cells[i]} ${cells[i + 1]}`.replace(/\s*\([^)]*\d{4}\s*\)\s*$/, '').trim();
  }
  return null;
}

// Inna Ivanina & Bill McMichael: never our hosts — by surname, by both first names, and by their own tab,
// so a row of theirs that says only «ACI 9» is excluded too.
const INNA_BILL_RE = /ivanina|mcmichael|\binna\b[^\n]{0,12}\bbill\b|\bbill\b[^\n]{0,12}\binna\b/i;
const INNA_BILL_GID = '1370395210';
const isInnaBillTab = (tabName, gid) => String(gid || '') === INNA_BILL_GID || INNA_BILL_RE.test(String(tabName || ''));

function parseTimeToMinutes(text) {
  if (!text) return null;
  const m = text.match(/(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const minute = parseInt(m[2], 10);
  const ampm = m[3] ? m[3].toUpperCase() : null;
  if (ampm === 'AM') {
    if (hour === 12) hour = 0;
  } else if (ampm === 'PM') {
    if (hour !== 12) hour += 12;
  }
  return hour * 60 + minute;
}

// Arizona is fixed UTC-7 (no DST) and Moscow is fixed UTC+3 (no DST), so the
// gap between them is always exactly 10 hours. Deriving Moscow time from the
// Arizona column arithmetically is both simpler and more reliable than
// reading the sheet's own MSK column, which is sometimes just blank for a
// given month's block — and it also tells us for free whether the Moscow
// clock has rolled over to the next calendar day.
const AZ_TO_MSK_OFFSET_MIN = 600;

function deriveMsk(azMin) {
  if (azMin === null || azMin === undefined) return { min: null, dayOffset: 0 };
  const raw = azMin + AZ_TO_MSK_OFFSET_MIN;
  return { min: ((raw % 1440) + 1440) % 1440, dayOffset: Math.floor(raw / 1440) };
}

// Arizona is fixed UTC-7 — turns an event's AZ-local start (e.date, the
// AZ calendar day at UTC midnight, plus e.azStartMin AZ-local minutes)
// back into an absolute instant, so it can be compared against "now".
const AZ_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

function azStartInstant(e) {
  return e.date.getTime() + e.azStartMin * 60000 + AZ_UTC_OFFSET_MS;
}

// A "host needed" solicitation for a slot whose Arizona start time has
// already passed is actively misleading — asking people to sign up for
// something that already happened. Every "missing host" listing (/check,
// /weekly's warning block + CTA, the daily diff-check's recap) filters
// on this, but NOT /weekly's full per-event listing, which deliberately
// keeps past events visible as a historical record regardless of host
// status — see buildWeeklyMessage.
function isPastAzStart(e, now) {
  return azStartInstant(e) <= now.getTime();
}

// Programs excluded from ALL host-tracking. Two lists with different
// matching rules, because the safe signal depends on the tab:
//
// EXCLUDED_BY_TITLE_ONLY — matched ONLY against the event's own title, NEVER
// e.tabName/programLabel. "DCC & GBOCS" (gid 104338179) shares a sheet with
// several unrelated programs one after another, and a segment only gets a
// fresh programLabel in findHeaderSegments when it repeats its own
// standalone title row — a segment that doesn't carry the PREVIOUS
// segment's label forward instead. Confirmed directly: the unrelated
// "Foundational Debate Masters Training with Ben Kramer" segment right
// after Pramana's inherits "Pramana..." as its programLabel this same way —
// so matching Pramana against tabName would silently exclude THAT other,
// unrelated program's real open slots too. Title-only avoids this entirely.
//
// EXCLUDED_BY_TITLE_OR_TABNAME — matched against title OR programLabel,
// for a tab confirmed single-program end-to-end, where a title-only match
// would miss real rows. "ACI with Inna Ivanina and Bill McMichael" (gid
// 1370395210) has one row, a same-day "Review Class" add-on right after
// "Class 10", whose own title cell doesn't mention McMichael at all — but
// the segment's programLabel does, and reliably: this tab's own zoom-link
// preamble reads "ZOOM ACI 7:" / "ZOOM ACI 8:" instead of the usual "ZOOM
// LINK'S:" that hasNearbyZoomLink checks for, so its real titles ("ACI 7,
// The Bodhisattva Vows...", "ACI 8, Death and the Realms of Existence...")
// never actually get detected — programLabel stays on the tabs-config.json
// fallback name for every event on the tab, start to finish, with no
// mislabeling risk the way DCC & GBOCS has. "McMichael" alone (rather than
// the fuller "Bill & Inna McMichael") is what's shared between the titles
// and that fallback name ("...and Bill McMichael") — confirmed as unique
// to this tab across every other tab checked.
// Elena: temporary while she confirms with Marina whether Inna's classes
// get their own (non-WVP) hosts — not a permanent policy decision.
//
// EXCLUDED_BY_TITLE_OR_GENERIC_ROW_UNDER_LABEL — "THE BREAKFAST CLUB with Nick
// Lashaw" (same shared gid 104338179 tab as Pramana; its hosts are not from
// our volunteer group). Its own segment DOES get the right programLabel (it
// has its own standalone title row), but some of its rows carry only a bare
// "Class 3" as the title (confirmed: the Sep 24 2026 row), so a title-only
// match would miss them. Matching the label alone would be the same
// inheritance trap as Pramana above (a later program added below it without
// its own title row would inherit this label and vanish). So: excluded when
// the title names the program, OR when the label is this program AND the
// title has no "… with …" program name of its own (every real program title
// on this sheet has one) — a different program inheriting the label keeps
// showing up.
// 2026-11-01 (Elena): Pramana returned to the Announce although it was
// "excluded". Root cause: the old rule compared the title with ONE exact,
// case-sensitive string ("Pramana - The Emptiness of Colors with Adam Andrade &
// Juan Jasso"), so any other title of the same program ("#47 Pramana - Door to
// Emptiness with Juan Jasso", a different dash, double spaces, another case) or
// a row whose title is only a topic under the Pramana label slipped through.
// Now every comparison is on a normalised string (lower case, dashes and
// whitespace folded) and goes by short, stable markers, not whole titles.
//
// Per program:
// * PRAMANA - "pramana" ANYWHERE in the title or in the program label; plus
//   the program's own people/subtitle ("adam andrade", "juan jasso",
//   "emptiness of colors") in the title, for rows whose title omits the word.
//   A row under the Pramana label whose title names ANOTHER program ("... with
//   ..." and none of those markers) is NOT excluded: on the shared gid
//   104338179 tab the next program (e.g. "Foundational Debate Masters Training
//   with Ben Kramer") inherits the Pramana label when it has no standalone
//   title row. A bare title ("Class 12", "") under the Pramana label is
//   excluded.
// * ACI with Inna Ivanina and Bill McMichael - "mcmichael" / "ivanina" in the
//   title OR the label (the tab is single-program end to end).
// * THE BREAKFAST CLUB with Nick Lashaw - "breakfast club" / "nick lashaw" in
//   the title, or the label is that program and the title has no "... with ..."
//   of its own (same inheritance trap as Pramana).
const normProgramText = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')
    .replace(/[\s ]+/g, ' ')
    .trim();

const EXCLUDED_ALWAYS_BY_TITLE_OR_LABEL = ['mcmichael', 'ivanina'];
const PRAMANA_TITLE_MARKERS = ['pramana', 'adam andrade', 'juan jasso', 'emptiness of colors'];
const BREAKFAST_MARKERS = ['breakfast club', 'nick lashaw'];

function isExcludedProgramEvent(title, tabName = '') {
  const t = normProgramText(title);
  const l = normProgramText(tabName);
  const hasOwnProgramName = /\bwith\b/.test(t);

  // Programs Elena marked "hosts not needed" (button / /program_no), see programRules.js.
  try {
    if (require('./programRules').isExcludedByRules(title, tabName)) return true;
  } catch {
    /* ignore */
  }

  if (EXCLUDED_ALWAYS_BY_TITLE_OR_LABEL.some((m) => t.includes(m) || l.includes(m))) return true;
  if (INNA_BILL_RE.test(t) || INNA_BILL_RE.test(l)) return true;

  if (PRAMANA_TITLE_MARKERS.some((m) => t.includes(m))) return true;
  if (l.includes('pramana') && !hasOwnProgramName) return true;

  if (BREAKFAST_MARKERS.some((m) => t.includes(m))) return true;
  if (BREAKFAST_MARKERS.some((m) => l.includes(m)) && !hasOwnProgramName) return true;
  return false;
}

const isoDay = (d) => d.toISOString().slice(0, 10);

// RULE (Elena, 2026-10-13): a row with the word "off" in ANY of its text cells
// (title column or any other; any case; as a whole word) is a day with NO
// broadcast, e.g. "off" in the title of the Oct 12 Xuanzang's Tower slots. Such a
// row is not an event: it never reaches the Announce, /check, the counters, or
// the host diff. Only the TEXT counts — never cell colours. Hidden / grouped
// rows are in the CSV export as well, so they are read like any other. Skipped
// rows are kept on `events.offEvents` so a person can see what was left out.
// Links are ignored (a URL containing "/off/" is not a note).
const OFF_WORD = /(^|[^A-Za-z0-9])off([^A-Za-z0-9]|$)/i;

function rowMarkedOff(row) {
  return row.some((cell) => {
    const text = normalize(cell);
    return text.length > 0 && !/^https?:\/\//i.test(text) && OFF_WORD.test(text);
  });
}

const REBROADCAST_TITLE_RE = /rebroadcast/i;
// Is this tab (gid) one where hosts are looked for? (whitelist in programRules.js; no gid → yes)
function isWhitelistedTab(gid) {
  try {
    return require('./programRules').isTabAllowed(gid);
  } catch {
    return true;
  }
}

// The session title is empty (e.g. the cell held only the note): take it from another cell of the
// same row, left of the Host column — nearest to the title column; text only (not times/dates/
// names of one word), not the note, not a pause.
function fallbackTitle(row, seg) {
  const skip = new Set([seg.dateCol, seg.azCol, seg.azEndCol, seg.mskCol, seg.hostCol, seg.coHostCol, seg.titleCol]);
  let best = '';
  let bestDist = Infinity;
  for (let c = 0; c < seg.hostCol; c++) {
    if (skip.has(c)) continue;
    const v = stripTitleNote(normalize(row[c]));
    if (v.length < 10 || (v.match(/[A-Za-zА-Яа-я]/g) || []).length < 6) continue;
    if (/\d{1,2}:\d{2}/.test(v) || /^#/.test(v) || BREAK_TITLE_RE.test(v) || /^https?:\/\//i.test(v)) continue;
    const dist = Math.abs(c - seg.titleCol);
    if (dist < bestDist) {
      best = v;
      bestDist = dist;
    }
  }
  return best;
}
const BREAK_TITLE_RE = /^\s*(long\s+)?break\s*$/i;

// The long standing note some tabs put in front of the session title («Please note that only
// volunteers listed in the table … Please take care of your seeds.») is not part of the title.
function stripTitleNote(title) {
  return String(title || '').replace(/^\s*please note\b[\s\S]*?\bseeds\.?\s*/i, '').trim();
}

// opts.withRoles: also attach `roles` (helper places per role, see helperRoles.js) — used only by
// the /helpers page; every other caller gets exactly the events it always got.
function parseTabEvents(tabName, rows, opts = {}) {
  const segments = findHeaderSegments(rows, tabName);
  const events = [];
  const offEvents = [];
  const tempExcluded = [];
  const untitled = [];
  const tabAllowed = Boolean(opts.withRoles || opts.noWhitelist) || isWhitelistedTab(opts.gid);
  let tabYear = null; // last year seen in an explicit Data date — base for year-less cells

  for (const seg of segments) {
    let lastKnownDate = null;

    for (let r = seg.headerRowIndex + 1; r < seg.endRowIndex; r++) {
      const row = rows[r];
      let title = stripTitleNote(normalize(row[seg.titleCol]));
      if (!title) title = fallbackTitle(row, seg);
      const rawHost = normalize(row[seg.hostCol]);
      let azStartMin = parseTimeToMinutes(row[seg.azCol]);
      let azEndMin = parseTimeToMinutes(row[seg.azEndCol]);
      // Start and end in one cell (only when there is no end-time cell): everything else is read as before.
      const timeCell = String(row[seg.azCol] || '').replace(/\s+/g, ' ').trim();
      const oneCell = azEndMin === null ? parseOneCellAz(timeCell, null) : null;
      if (oneCell) {
        azStartMin = oneCell.start;
        azEndMin = oneCell.end;
      }

      // A real, already-scheduled slot can have its topic/host cells blank
      // (topic not decided yet, or nobody's signed up as host — it should
      // still show up asking for one) — so we can't gate on title or host.
      // What every real slot DOES have is a full start–end time, which is
      // exactly what a stray non-schedule row (a leftover archive/materials
      // row, an unused duplicate template row) lacks — so that's the actual
      // gate. A second class on the same day (e.g. a same-morning Q&A right
      // after the main class) often doesn't repeat the date, only the time,
      // so a dateless-but-timed row still falls back to whatever date the
      // segment most recently saw.
      // The date comes ONLY from the Data column (see parseDateFromText); the
      // title's date is just cross-checked below.
      const doubts = [];
      const dateCell = normalize(row[seg.dateCol] || '');
      const baseYear = (lastKnownDate && lastKnownDate.getUTCFullYear()) || tabYear || new Date().getUTCFullYear();
      const cellInfo = parseDataCellDate(dateCell, baseYear);
      let date = null;
      if (cellInfo) {
        date = cellInfo.date;
        lastKnownDate = date;
        tabYear = date.getUTCFullYear();
        if (cellInfo.weekdayConflict) doubts.push({ code: 'weekday-mismatch', note: `в ячейке даты «${dateCell}» число и день недели не совпадают` });
        if (cellInfo.yearGuessed) doubts.push({ code: 'year-guessed', note: `в ячейке даты «${dateCell}» нет ни года, ни дня недели — принял ${date.getUTCFullYear()} год` });
      } else if (azStartMin !== null && azEndMin !== null && lastKnownDate) {
        date = lastKnownDate;
        if (dateCell) doubts.push({ code: 'date-unreadable', note: `ячейку даты «${dateCell}» не удалось прочитать — взял дату предыдущей строки (${formatDDMM(date)})` });
      }
      // For a one-cell row the Arizona date written in that cell wins over the Data column (for night
      // sessions Data holds the next day).
      if (oneCell) date = parseOneCellAz(timeCell, date || lastKnownDate).date;
      if (!date || azStartMin === null || azEndMin === null) continue;
      if (oneCell && CANCELLED_TITLE_RE.test(title)) continue;
      if (isInnaBillTab(tabName, opts.gid)) continue;
      const programLabel = (oneCell && blockTitleAbove(rows, seg.headerRowIndex)) || seg.programLabel;
      // PERMANENT RULES (Elena, 2026-11-08): (1) a row whose whole title is «Break» / «Long Break»
      // (any case, whole title only — never a substring of a longer name) is a pause, not a
      // broadcast: no host needed, never an event anywhere. (2) A row whose start time equals its
      // end time is not a broadcast either.
      if (BREAK_TITLE_RE.test(title)) continue;
      if (azStartMin === azEndMin) continue;
      if (isExcludedProgramEvent(title, programLabel)) continue;
      // PERMANENT (Elena, 2026-11-08, Nastya answered): «Rebroadcast» anywhere in the title (any
      // case) — Elena picks hosts for re-broadcasts herself, so they never reach the Announce,
      // reminders, summaries, «24 h» or counters. The /helpers page (opts.withRoles) still shows them.
      if (!opts.withRoles && REBROADCAST_TITLE_RE.test(title)) {
        tempExcluded.push({ title, tabName: programLabel, date });
        continue;
      }
      // PERMANENT (Elena, 2026-11-09): hosts are looked for ONLY in whitelisted tabs (programRules.js:
      // tabs.whitelist, stored on the volume). Events of any other tab never reach the Announce,
      // reminders, summaries, «24 h» or counters. /helpers (opts.withRoles) is unaffected.
      if (!tabAllowed) continue;
      // A card must carry the real session name: no title in the row (after cutting the note and
      // looking at the neighbouring cells) → not an Announce event; reported to Elena separately.
      if (!title && !opts.withRoles && !rowMarkedOff(row)) {
        untitled.push({ tabName: programLabel, sheetTab: tabName, row: r + 1, date, azStartMin, azEndMin, hasHost: rawHost.length > 0 });
        continue;
      }

      // The date comes only from Data + AZ; a different date in the title is no longer a reason
      // to hold the Announce (Elena, 2026-11-08) — kept as `titleDate` for the «strays» note only.
      const titleDate = parseDateFromText(title);
      // A session may run past midnight (23:00–01:00), so the length is taken
      // modulo a day; zero or more than 10 hours means a typo in the times.
      const durationMin = (((azEndMin - azStartMin) % 1440) + 1440) % 1440;
      if (durationMin === 0 || durationMin > 600) {
        doubts.push({ code: 'time-odd', note: `время в таблице выглядит странно (начало ${formatPoint24h(azStartMin)}, конец ${formatPoint24h(azEndMin)} по AZ)` });
      }

      const coHost = seg.coHostCol !== -1 ? normalize(row[seg.coHostCol]) : '';

      // A segment-level "no host needed" note (see findNoHostNeededNote)
      // only fills in for a row that's genuinely blank — if someone signed
      // up as host anyway despite the note, that real name wins.
      const host = rawHost.length > 0 ? rawHost : seg.hostNotRequiredNote || '';
      const hasHost = rawHost.length > 0 || Boolean(seg.hostNotRequiredNote);

      const mskStart = deriveMsk(azStartMin);
      const mskEnd = azEndMin !== null ? deriveMsk(azEndMin) : { min: null, dayOffset: mskStart.dayOffset };

      const event = {
        row: r + 1, // sheet row of this session (1-based) — lets a link point straight at it
        hostCol: seg.hostCol, // 0-based index of the «Host» column of this block (link → Host cell)
        tabName: programLabel,
        title,
        host,
        coHost,
        hasHost,
        date,
        titleDate, // for cross-checking only — never used as the event's date
        doubts, // [{code, note}] — anything about this row that needs a human look
        azStartMin,
        azEndMin,
        mskStartMin: mskStart.min,
        mskStartDayOffset: mskStart.dayOffset,
        mskEndMin: mskEnd.min,
        mskEndDayOffset: mskEnd.dayOffset,
      };
      if (opts.withRoles) event.roles = extractRoles(rows, seg, r);
      if (rowMarkedOff(row)) offEvents.push(event);
      else events.push(event);
    }
  }
  events.offEvents = offEvents;
  events.tempExcluded = tempExcluded;
  events.untitled = untitled;
  return events;
}

async function fetchTabEvents(spreadsheetId, tab, opts = {}) {
  const url = csvUrl(spreadsheetId, tab.gid);
  const res = await fetchWithTimeout(url, 25000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const rows = parseCsv(text);
  const events = parseTabEvents(tab.name, rows, { ...opts, gid: String(tab.gid) });
  // Deep link to the PHYSICAL tab this event was read from — attached here,
  // not looked up later from e.tabName, because a multi-program tab (e.g.
  // "DCC & GBOCS") reports several different programLabel values off one
  // gid; matching by name later could point at the wrong tab or no tab at
  // all. /check's per-event listing uses this so each open slot links
  // straight to where its host would actually sign up, not the general
  // host-signup sheet.
  const tabUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit?gid=${tab.gid}#gid=${tab.gid}`;
  const withUrl = events.map((e) => ({ ...e, tabUrl, sheetTab: tab.name, tabGid: String(tab.gid), ...(opts.withRoles ? { configTab: tab.name } : {}) }));
  withUrl.untitled = events.untitled || [];
  withUrl.offEvents = (events.offEvents || []).map((e) => ({ ...e, tabUrl }));
  withUrl.tempExcluded = events.tempExcluded || [];
  return withUrl;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Google's CSV-export endpoint answers a burst of simultaneous requests
// against the SAME spreadsheet with intermittent HTTP 409s and aborted
// connections — firing all tabs at once via Promise.all (12, now 13, tabs)
// reproduced this reliably. staggerMs offsets each tab's first attempt so
// they don't all land in the same instant, and up to 2 retries with a
// short backoff absorb whatever's still transient after that.
async function fetchTabEventsResilient(spreadsheetId, tab, staggerMs = 0, opts = {}) {
  if (staggerMs) await sleep(staggerMs);
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await fetchTabEvents(spreadsheetId, tab, opts);
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await sleep(attempt * 800);
    }
  }
  throw lastErr;
}

// Fetches every tab's events, staggered and retried — shared by
// collectWeekEvents (/check, /weekly, Sunday auto-announce) and
// runDailyHostDiffCheck so both get the same resilience against Google's
// rate limiting. Returns one entry per tab; `error` is set instead of
// `events` for a tab that never succeeded after retries.
async function fetchAllTabEvents(spreadsheetId, tabs, opts = {}) {
  const results = [];
  await Promise.all(
    tabs.map(async (tab, i) => {
      try {
        const events = await fetchTabEventsResilient(spreadsheetId, tab, i * 150, opts);
        results.push({ tab, events });
      } catch (err) {
        results.push({ tab, error: err });
      }
    })
  );
  return results;
}

// Bali (Asia/Makassar) is a fixed UTC+8 zone, no DST — same shift-the-clock
// trick used for the verse schedule in verse/progress.js, kept independent
// here. Every week-range calculation below keys off the Bali calendar date
// of `now`, not the server's/UTC's — otherwise, during the ~8h/day window
// where the UTC date still lags a day behind Bali's, "today" would resolve
// to yesterday and the whole week would silently shift back by one (this is
// exactly what made /check show last week's range on a Monday morning).
const BALI_OFFSET_MS = 8 * 60 * 60 * 1000;

function baliNow(now = new Date()) {
  return new Date(now.getTime() + BALI_OFFSET_MS);
}

// The week containing the Bali calendar date of `now`, Monday to Sunday.
// Used by /check and by /weekly (manual), both of which should always show
// the week that contains "today" in Bali, regardless of which day of the
// week they're run on.
function getCurrentWeekRange(now = new Date()) {
  const bali = baliNow(now);
  const day = bali.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (day + 6) % 7;
  const start = new Date(Date.UTC(bali.getUTCFullYear(), bali.getUTCMonth(), bali.getUTCDate() - daysSinceMonday));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 6));
  return { start, end };
}

// The week AFTER the one containing the Bali calendar date of `now`, Monday
// to Sunday. Used ONLY by the Sunday 10:00-Bali auto-announce — the one
// deliberate exception to "current week = week containing today", since on
// Sunday the week containing today is the one that's already almost over.
function getNextWeekRange(now = new Date()) {
  const { start: currentStart } = getCurrentWeekRange(now);
  const start = new Date(Date.UTC(currentStart.getUTCFullYear(), currentStart.getUTCMonth(), currentStart.getUTCDate() + 7));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + 6));
  return { start, end };
}

function inRange(date, start, end) {
  return date >= start && date <= end;
}

async function collectWeekEvents(range, opts = {}) {
  const config = loadConfig();
  const allEvents = [];
  const allOff = [];
  const allTemp = [];
  const allUntitled = [];
  const failedTabs = [];
  const debugCounts = [];

  // opts.extraTabs: tabs to read in addition to the configured ones (only the /helpers page passes them)
  const tabsToRead = [...config.tabs, ...(opts.extraTabs || []).filter((t) => !config.tabs.some((c) => String(c.gid) === String(t.gid)))];
  const results = await fetchAllTabEvents(config.spreadsheetId, tabsToRead, opts);
  for (const { tab, events, error } of results) {
    if (error) {
      debugCounts.push({ name: tab.name, total: 0, inRange: 0, error: error.message });
      failedTabs.push(`${tab.name}: ${error.message}`);
      continue;
    }
    const inRangeCount = events.filter((e) => inRange(e.date, range.start, range.end)).length;
    debugCounts.push({ name: tab.name, total: events.length, inRange: inRangeCount });
    allEvents.push(...events);
    allOff.push(...(events.offEvents || []));
    allTemp.push(...(events.tempExcluded || []));
    allUntitled.push(...(events.untitled || []));
  }

  const events = allEvents
    .filter((e) => inRange(e.date, range.start, range.end))
    .sort((a, b) => a.date - b.date || (a.azStartMin ?? 0) - (b.azStartMin ?? 0));

  // Sessions without a host whose TITLE names a day of this week but whose
  // Data column puts them outside it (the ACI 18 case). They are not in
  // `events` — the Data column decides — but they are reported so a person
  // can see that the sheet disagrees with itself.
  const strays = allEvents
    .filter((e) => !e.hasHost && e.titleDate && inRange(e.titleDate, range.start, range.end) && !inRange(e.date, range.start, range.end))
    .sort((a, b) => a.date - b.date || (a.azStartMin ?? 0) - (b.azStartMin ?? 0));

  // Rows marked "off" (no broadcast) that fall in this week — left out of
  // everything, listed only so a person can see what was skipped.
  const skippedOff = allOff
    .filter((e) => inRange(e.date, range.start, range.end))
    .sort((a, b) => a.date - b.date || (a.azStartMin ?? 0) - (b.azStartMin ?? 0));

  const tempExcluded = allTemp.filter((e) => inRange(e.date, range.start, range.end));
  const untitled = allUntitled.filter((e) => inRange(e.date, range.start, range.end));
  return { events, failedTabs, debugCounts, strays, skippedOff, tempExcluded, untitled };
}

// One "needs checking" entry as HTML: where the session is, what the sheet
// says, and what looks wrong with it.
function describeDoubt(e) {
  const when = `${formatDDMM(e.date)}, ${formatRange24h(e.azStartMin, e.azEndMin)} AZ`;
  const notes = (e.doubts || []).map((d) => `   – ${escapeHtml(d.note)}`);
  return [`• <b>${escapeHtml(e.tabName)}</b> — «${escapeHtml(e.title || 'без названия')}», ${when}`, ...notes].join('\n');
}

function formatDebugCounts(debugCounts, range) {
  const lines = debugCounts.map((d) => {
    if (d.error) return `${d.name}: ошибка (${d.error})`;
    return `${d.name}: ${d.inRange} в диапазоне (всего в таблице: ${d.total})`;
  });
  return `🔍 Debug (${formatWeekRangeEn(range.start, range.end)}):\n${lines.join('\n')}`;
}

const MONTHS_EN_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_RU_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function formatMonthDayEn(date) {
  return `${MONTHS_EN_FULL[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function formatMonthDayShortEn(date) {
  return `${MONTHS_EN_FULL[date.getUTCMonth()].slice(0, 3)} ${date.getUTCDate()}`;
}

function formatMonthDayRu(date) {
  return `${date.getUTCDate()} ${MONTHS_RU_GENITIVE[date.getUTCMonth()]}`;
}

function formatWeekRangeEn(start, end) {
  const sameMonth = start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear();
  if (sameMonth) return `${MONTHS_EN_FULL[start.getUTCMonth()]} ${start.getUTCDate()}–${end.getUTCDate()}`;
  return `${MONTHS_EN_FULL[start.getUTCMonth()]} ${start.getUTCDate()} – ${MONTHS_EN_FULL[end.getUTCMonth()]} ${end.getUTCDate()}`;
}

function formatWeekRangeRu(start, end) {
  const sameMonth = start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear();
  if (sameMonth) return `${start.getUTCDate()}–${end.getUTCDate()} ${MONTHS_RU_GENITIVE[end.getUTCMonth()]}`;
  return `${start.getUTCDate()} ${MONTHS_RU_GENITIVE[start.getUTCMonth()]} – ${end.getUTCDate()} ${MONTHS_RU_GENITIVE[end.getUTCMonth()]}`;
}

function addDays(date, n) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + n));
}

// The Moscow calendar date for an event's start — same as e.date whenever
// the AZ→MSK shift doesn't cross midnight, one day later when it does.
// Every place that prints a Moscow time prints this alongside it (never
// just the Arizona date, even when the two happen to match) so a
// wrong/missing day-rollover is visible at a glance instead of requiring
// mental math — see the /check Aug 17→18 bug this was built to catch.
function mskDate(e) {
  return addDays(e.date, e.mskStartDayOffset);
}

function pad2(n) {
  return n.toString().padStart(2, '0');
}

function to12h(min) {
  const norm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  const period = h < 12 ? 'AM' : 'PM';
  let h12 = h % 12;
  if (h12 === 0) h12 = 12;
  return { h: h12, m, period };
}

function formatPoint12h(min) {
  if (min === null || min === undefined) return '—';
  const t = to12h(min);
  return `${t.h}:${pad2(t.m)} ${t.period}`;
}

function formatPoint24h(min) {
  if (min === null || min === undefined) return '—';
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
}

function formatRange12h(startMin, endMin) {
  if (startMin === null || startMin === undefined) return '—';
  const s = to12h(startMin);
  if (endMin === null || endMin === undefined) {
    return `${s.h}:${pad2(s.m)} ${s.period}`;
  }
  const e = to12h(endMin);
  const samePeriod = s.period === e.period;
  const sPart = samePeriod ? `${s.h}:${pad2(s.m)}` : `${s.h}:${pad2(s.m)} ${s.period}`;
  return `${sPart}–${e.h}:${pad2(e.m)} ${e.period}`;
}

function formatRange24h(startMin, endMin) {
  if (startMin === null || startMin === undefined) return '—';
  const sh = Math.floor(startMin / 60);
  const sm = startMin % 60;
  if (endMin === null || endMin === undefined) return `${pad2(sh)}:${pad2(sm)}`;
  const norm = ((endMin % 1440) + 1440) % 1440;
  const eh = Math.floor(norm / 60);
  const em = norm % 60;
  return `${pad2(sh)}:${pad2(sm)}–${pad2(eh)}:${pad2(em)}`;
}

// Strips the trailing "(Mon DD, YYYY)" (and anything after it, like
// "no translation") that almost every session title ends with, since the
// date is already shown on its own line.
function sessionLabel(title) {
  const m = title.match(/\([A-Za-z]{3,9}\.?\s+\d{1,2},?\s*\d{4}\)/);
  const cut = m ? title.slice(0, m.index) : title;
  return cut.trim().replace(/[-–—]\s*$/, '').trim();
}

// "{tabName} — {session label}", but some already-scheduled events have no
// title yet (topic not decided, host signed up anyway) — don't show a bare
// trailing dash for those, just the program name on its own.
function programLine(tabName, title) {
  const label = sessionLabel(title);
  return label ? `${tabName} — ${label}` : tabName;
}

// All /check and /weekly messages are sent with parse_mode: 'HTML' (see
// index.js) so the program-name link/bold treatment below works — which
// means every piece of free text from the spreadsheet (tab names, session
// titles, host names) flowing into that message MUST go through this
// first, or a stray & < > breaks Telegram's parser and the whole message
// fails to send (the exact class of bug /курсы hit with unescaped
// zoomCode/zoomLink).
function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Program name: a ✅/📛 marker for THIS event's own host status (assigned
// vs still needed — recomputed per event, never a fixed program-type
// icon), then the name itself, always bold. Linked to its tab ONLY while
// a host is still needed — the link itself (blue, underlined) is a
// second copy of the same "needs a host" signal, not decoration, so it
// must disappear the moment someone hosts. `text` may be a raw tab name
// (/check) or a full "{tab} — {session}" programLine (/weekly); either
// way it's escaped here, once, right before formatting — callers must
// pass the RAW value, never pre-escaped.
function formatProgramNameHtml(text, url, hasHost) {
  const marker = hasHost ? '✅' : '📛';
  const escaped = escapeHtml(text);
  const bold = hasHost || !url ? `<b>${escaped}</b>` : `<b><a href="${url}">${escaped}</a></b>`;
  return `${marker} ${bold}`;
}

function ruIsOneForm(n) {
  return n % 10 === 1 && n % 100 !== 11;
}

function ruFewForm(n) {
  const n10 = n % 10;
  const n100 = n % 100;
  return n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14);
}

function ruHostPhrase(n) {
  if (ruIsOneForm(n)) return `НУЖЕН ${n} ХОСТ`;
  return `НУЖНЫ ${n} ${ruFewForm(n) ? 'ХОСТА' : 'ХОСТОВ'}`;
}

function enHostPhrase(n) {
  return `NEEDED ${n} HOST${n === 1 ? '' : 'S'}`;
}

function ruBroadcastWord(n) {
  if (ruIsOneForm(n)) return 'эфир';
  return ruFewForm(n) ? 'эфира' : 'эфиров';
}

function ruMissingHeader(n) {
  if (ruIsOneForm(n)) return `${n} хост ещё не назначен — пожалуйста, откликнитесь!`;
  return `${n} ${ruFewForm(n) ? 'хоста' : 'хостов'} ещё не назначены — пожалуйста, откликнитесь!`;
}

function enMissingHeader(n) {
  return n === 1
    ? 'One host is still not assigned — please respond!'
    : `${n} hosts are still not assigned — please respond!`;
}

// ---- /check event blocks (only used for the "missing host" listing) ----

function checkEventBlockEn(e) {
  return [
    formatProgramNameHtml(e.tabName, e.tabUrl, e.hasHost),
    `🕒 Arizona: ${formatMonthDayEn(e.date)}, ${formatRange12h(e.azStartMin, e.azEndMin)}`,
    `🕒 Moscow: ${formatMonthDayEn(mskDate(e))}, ${formatRange12h(e.mskStartMin, e.mskEndMin)}`,
    '👤 Host: needed',
  ].join('\n');
}

function checkEventBlockRu(e) {
  return [
    formatProgramNameHtml(e.tabName, e.tabUrl, e.hasHost),
    `🕒 Аризона: ${formatMonthDayRu(e.date)}, ${formatRange24h(e.azStartMin, e.azEndMin)}`,
    `🕒 Москва: ${formatMonthDayRu(mskDate(e))}, ${formatRange24h(e.mskStartMin, e.mskEndMin)}`,
    '👤 Хост: нужен',
  ].join('\n');
}

// A tab that failed to load (Google Sheets rate-limiting/timeout, see
// fetchAllTabEvents) means the schedule picture below is incomplete — the
// host status for whatever's on THAT tab is simply unknown, not "fine".
// This must never be silently dropped: without it, a burst of transient
// fetch failures reads as "0 events found" and both buildCheckMessage and
// buildWeeklyMessage would otherwise report a confident all-clear over
// data that's actually missing most of the schedule.
function partialDataWarningEn(failedTabs) {
  if (failedTabs.length === 0) return '';
  return [
    `⚠️ Could not fully check the schedule — ${failedTabs.length} tab${failedTabs.length === 1 ? '' : 's'} failed to load:`,
    failedTabs.map(escapeHtml).join('\n'),
    'This result may be incomplete — please try again in a minute.',
  ].join('\n');
}

function partialDataWarningRu(failedTabs) {
  if (failedTabs.length === 0) return '';
  return [
    `⚠️ Не удалось полностью проверить расписание — часть вкладок не загрузилась (${failedTabs.length}):`,
    failedTabs.map(escapeHtml).join('\n'),
    'Результат может быть неполным, попробуйте ещё раз через минуту.',
  ].join('\n');
}

// ---- /check compact layout ----

const MONTHS_RU_NOMINATIVE = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

// "сентябрь 21–27" (month first, nominative) — the exact header wording
// Elena specified for /check, unlike formatWeekRangeRu's "21–27 сентября".
function formatWeekRangeRuMonthFirst(start, end) {
  const sameMonth = start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear();
  if (sameMonth) return `${MONTHS_RU_NOMINATIVE[start.getUTCMonth()]} ${start.getUTCDate()}–${end.getUTCDate()}`;
  return `${MONTHS_RU_NOMINATIVE[start.getUTCMonth()]} ${start.getUTCDate()} – ${MONTHS_RU_NOMINATIVE[end.getUTCMonth()]} ${end.getUTCDate()}`;
}

// One line: shared date when AZ and MSK fall on the same day, otherwise both
// dates up front and both time ranges after.
function compactCheckDateLine(e) {
  const mskD = mskDate(e);
  const az = formatRange24h(e.azStartMin, e.azEndMin);
  const msk = formatRange24h(e.mskStartMin, e.mskEndMin);
  if (mskD.getTime() === e.date.getTime()) return `🗓 ${formatDDMM(e.date)} · AZ ${az} · MCK ${msk}`;
  return `🗓 AZ (<b>${formatDDMM(e.date)}</b>): ${az} · MCK (<b>${formatDDMM(mskD)}</b>): ${msk}`;
}

// Program name links to its own tab (same helper as the Sunday announce /
// /next_week; every event listed here is unstaffed, so it is always a link).
function compactCheckEventBlock(e) {
  return [compactCheckDateLine(e), sundayProgramName(e), '✅ / ❌ ?'].join('\n');
}

// Who holds a ✅ reservation, as text: "@username", else the profile name.
function reserverText(user) {
  if (user.username) return `@${user.username}`;
  return [user.first_name, user.last_name].filter(Boolean).join(' ') || 'участник';
}

// "Xuanzang's Tower — «Session 39 …», 17.10, 11:00–12:30 AZ" (HTML).
function checkEventLine(e) {
  const label = sessionLabel(e.title);
  return `${escapeHtml(e.tabName)}${label ? ` — «${escapeHtml(label)}»` : ''}, ${formatDDMM(e.date)}, ${formatRange24h(e.azStartMin, e.azEndMin)} AZ`;
}

// A reserved-but-not-yet-in-the-sheet session. NOT a session without a host.
function reservedLine(e, user) {
  return `🔒 Зарезервировал(а) ${escapeHtml(reserverText(user))}, ещё не вписан(а) в таблицу — ${checkEventLine(e)}`;
}

// /check when nothing is free: short, and lists what closed each session.
function buildCompactAllClosed(events, now, reservedOf) {
  const lines = ['✅ Все эфиры недели закрыты', ''];
  for (const e of events) {
    if (e.hasHost) lines.push(`👤 ${escapeHtml(e.host)} — ${checkEventLine(e)}`);
    else if (!isPastAzStart(e, now) && reservedOf(e)) lines.push(reservedLine(e, reservedOf(e)));
  }
  return lines.join('\n');
}

function buildCompactCheckBody(missing, range, tags, failedTabs, reservedLines = []) {
  const n = missing.length;
  const body = missing.map(compactCheckEventBlock).join('\n\n');
  const partial = failedTabs.length > 0;

  // Only the header + symbol legend is bilingual (EN then RU); dates, program
  // names and tags are language-neutral, so the event list appears ONCE.
  const enHead = [
    partial ? partialDataWarningEn(failedTabs) : null,
    `❗️‼️ NEED ${n} HOST${n === 1 ? '' : 'S'} this week, ${formatWeekRangeEn(range.start, range.end)}`,
    [
      "For any sessions that don't have a Host yet, please reply using one of these symbols:",
      '✅ — "I\'ll take this session and add myself to the schedule."',
      '❌ — "I\'m not able to be the Host." 🙏',
    ].join('\n'),
  ]
    .filter((part) => part !== null)
    .join('\n\n');

  const ruHead = [
    partial ? partialDataWarningRu(failedTabs) : null,
    `❗️‼️ ${ruHostPhrase(n)} на эту неделю, ${formatWeekRangeRuMonthFirst(range.start, range.end)}`,
    [
      'Там, где нет Хоста, отпишитесь, пожалуйста, указав значок:',
      '✅ - это значит «беру эфир, в расписание себя внёс»',
      '❌ - это значит «не получается быть хостом» 🙏',
    ].join('\n'),
  ]
    .filter((part) => part !== null)
    .join('\n\n');

  const parts = [enHead, ruHead, body];
  if (reservedLines.length > 0) parts.push(reservedLines.join('\n'));
  parts.push('🙏 Thank you / Спасибо 🌿');
  if (tags && tags.length > 0) parts.push(mainTags(tags).map((t) => escapeHtml(formatCommunityTag(t))).join(' '));
  return parts.join('\n\n');
}

// /check — only the events still missing a host; a short all-clear message
// if everything is covered. When some tabs failed to load, a confirmed
// all-clear is never possible — the warning replaces the "Hooray"/"Ура"
// claim instead of just decorating it, since "no open slots found" over
// partial data isn't the same fact as "no open slots exist". Also excludes
// any slot whose Arizona start time has already passed relative to `now`
// — asking for a host for something that already happened is misleading,
// even though it's technically still "this week".
//
// `compact` is the manual /check's newer look (one date+time line per event,
// "✅ / ❌ ?" instead of the "Host: needed" line, no links, full EN section
// then full RU section). The daily diff-check's pasted recap still calls this
// without it and keeps the older per-zone layout on purpose.
function buildCheckMessage(events, range, tags, failedTabs = [], now = new Date(), { compact = false, reservedOf = null } = {}) {
  // A session counts as CLOSED when the sheet names a host OR it has an active
  // ✅ reservation in the group (not undone). Only sessions with neither are
  // "missing"; a reserved one the sheet doesn't name yet gets its own 🔒 line.
  const unhosted = events.filter((e) => !e.hasHost && !isPastAzStart(e, now));
  const reservedList = reservedOf ? unhosted.filter((e) => reservedOf(e)) : [];
  const missing = reservedOf ? unhosted.filter((e) => !reservedOf(e)) : unhosted;
  const rangeEn = formatWeekRangeEn(range.start, range.end);
  const rangeRu = formatWeekRangeRu(range.start, range.end);
  const partial = failedTabs.length > 0;

  if (compact && reservedOf && missing.length === 0 && !partial) {
    return buildCompactAllClosed(events, now, reservedOf);
  }

  if (missing.length === 0) {
    const enBlock = partial
      ? [
          partialDataWarningEn(failedTabs),
          `No open slots found among the tabs that DID load for ${rangeEn} — but this is incomplete, not a confirmed all-clear.`,
        ].join('\n\n')
      : [
          `📝🎉 Hooray! All Zoom sessions for ${rangeEn} are fully covered with hosts. ✅`,
          'The schedule has been updated. 🙏',
          'Thank you, everyone, for your generous service and support! 💙',
        ].join('\n\n');
    const ruBlock = partial
      ? [
          partialDataWarningRu(failedTabs),
          `Среди загрузившихся вкладок открытых слотов на ${rangeRu} не найдено — но это неполные данные, а не подтверждённое "всё закрыто".`,
        ].join('\n\n')
      : [
          `📝🎉 Ура! На неделю ${rangeRu} все Zoom-эфиры с хостами. ✅`,
          'В табличке всё отмечено. 🙏',
          'Благодарим каждого за ваше щедрое служение и поддержку! 💙',
        ].join('\n\n');
    return [enBlock, ruBlock].join('\n\n');
  }

  if (compact) return buildCompactCheckBody(missing, range, tags, failedTabs, reservedList.map((e) => reservedLine(e, reservedOf(e))));

  const enBody = missing.map(checkEventBlockEn).join('\n\n');
  const ruBody = missing.map(checkEventBlockRu).join('\n\n');

  const enBlock = [
    partial ? partialDataWarningEn(failedTabs) : null,
    `📝 ‼️${enHostPhrase(missing.length)} for this week, ${rangeEn}`,
    '',
    enBody,
    '',
    '🙏 Thank you',
    '🌿',
  ]
    .filter((line) => line !== null)
    .join('\n');

  const ruBlock = [
    partial ? partialDataWarningRu(failedTabs) : null,
    `📝 ‼️${ruHostPhrase(missing.length)} на эту неделю с ${rangeRu}.`,
    '',
    ruBody,
    '',
    '🙏 Спасибо',
    '🌿',
  ]
    .filter((line) => line !== null)
    .join('\n');

  // No general host-signup link here on purpose — every open slot above
  // already has its own tab link baked into the bolded program name (see
  // checkEventBlockEn/Ru → formatProgramNameHtml), which is more useful
  // than one shared link to the whole spreadsheet.
  const parts = [enBlock, ruBlock];
  if (tags && tags.length > 0) parts.push(mainTags(tags).map((t) => escapeHtml(formatCommunityTag(t))).join(' '));

  return parts.join('\n\n');
}

// ---- Shared compact date/link helpers (/check, week cards, host reminder) ----
function formatDDMM(date) {
  return `${String(date.getUTCDate()).padStart(2, '0')}.${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Program name is a link to its own tab (e.tabUrl, gid from tabs-config.json)
// ONLY while the host slot is still open — same "link = still needs a host"
// signal as formatProgramNameHtml, minus the ✅/📛 marker and bold. Once a
// host is assigned it is plain text. (Used by /check.)
function sundayProgramName(e) {
  const name = escapeHtml(e.tabName);
  return !e.hasHost && e.tabUrl ? `<a href="${e.tabUrl}">${name}</a>` : name;
}

// Which event a button is about, readable without scrolling up: both time
// zones with their dates, or one shared date when AZ and MSK fall on the
// same day. Start times only. (Used by the host-reminder keyboard.)
function sundayButtonWhen(e) {
  const az = formatPoint24h(e.azStartMin);
  const msk = formatPoint24h(e.mskStartMin);
  const mskD = mskDate(e);
  if (mskD.getTime() === e.date.getTime()) return `${formatDDMM(e.date)} · AZ ${az} / MCK ${msk}`;
  return `AZ ${formatDDMM(e.date)} ${az} / MCK ${formatDDMM(mskD)} ${msk}`;
}

// ---- One-message-per-event weekly schedule (see cardButtons.js: sendWeekCards) ----
// The Sunday auto-announce and /next_week: a bilingual header, then ONLY the
// events still missing a host, each as its own numbered card in
// chronological order (hosted events are not shown at all — Mikhail's
// format). The title is plain bold text; the link to the event's tab lives
// only on the buttons (added by cardButtons.js). Closes with a thank-you line.

function keycapNumber(n) {
  return String(n)
    .split('')
    .map((d) => `${d}️⃣`)
    .join('');
}

function weekCardDateLine(e) {
  return `🗓 AZ: <b>${formatDDMM(e.date)}</b>, ${formatRange24h(e.azStartMin, e.azEndMin)} · MCK: <b>${formatDDMM(mskDate(e))}</b>, ${formatRange24h(e.mskStartMin, e.mskEndMin)}`;
}

// `restOfWeek`: an announce sent mid-week for what is still open ("for the rest of
// the week" / "до конца недели") instead of the usual "upcoming week" one.
function buildWeekCardParts(events, range, { restOfWeek = false, tags = [] } = {}) {
  const open = events.filter((e) => !e.hasHost);
  const n = open.length;

  const header = [
    `❗️‼️ NEED ${n} HOST${n === 1 ? '' : 'S'} for ${restOfWeek ? 'the rest of the week' : 'the upcoming week'}, ${formatWeekRangeEn(range.start, range.end)}`,
    '',
    'Please mark below by tapping:',
    "✅ - take this session - you'll be taken to that session's tab.",
    "❌ - can't do it - we'll know for sure who's not available 🙏",
    '',
    restOfWeek
      ? `❗️‼️ ${ruHostPhrase(n)} до конца недели, ${formatWeekRangeRu(range.start, range.end)}`
      : `❗️‼️ ${ruHostPhrase(n)} на предстоящую неделю, ${formatWeekRangeRuMonthFirst(range.start, range.end)}`,
    '',
    'Отметьтесь, пожалуйста, ниже, нажав на:',
    '✅ - беру эфир - попадёте во вкладку эфира.',
    '❌ - не могу - будем знать, кто точно не может 🙏',
    ...(tags.length > 0 ? ['', mainTags(tags).map(formatCommunityTag).join(' ')] : []),
  ].join('\n');

  const cards = open.map((e, i) => ({
    titleLine: `${keycapNumber(i + 1)} <b>${escapeHtml(e.tabName)}</b>`,
    dateLine: weekCardDateLine(e),
    tabUrl: sessionRowLink(e), // the button link (tab + row); the identity key stays in `event.tabUrl`
    label: sessionLabel(e.title), // session name, kept for the "all covered" messages
    when: sundayButtonWhen(e),
    // Identifies the sheet row again later (cardButtons.js: syncCardsWithSheet).
    event: { tabUrl: e.tabUrl || null, dateIso: e.date.toISOString(), azStartMin: e.azStartMin },
  }));

  const closing = '🙏 Thank you for your service / Спасибо за ваше служение 🌿';

  return { header, cards, closing, openCount: n };
}

// ---- "2 days out, still no host" reminder (see hostReminder.js) ----
// Separate from the Sunday announce and /next_week. One bilingual header
// (EN then RU), then ONLY the still-unstaffed events, each with its own
// "can't" counter, then the volunteer tags.

// Refuser = { id, username|null, name }. Counted in "N из M" only when the
// username matches one of the volunteer tags; anyone else who pressed is
// listed on a separate line so nobody's answer is lost or miscounted.
function refusalCounterRu(refusers, tags) {
  if (!refusers || refusers.length === 0) return '';
  const norm = (s) => String(s).replace(/^@/, '').toLowerCase();
  const refuserNames = new Set(refusers.filter((r) => r.username).map((r) => norm(r.username)));
  const tagNorms = new Set(tags.map(norm));
  const no = tags.filter((t) => refuserNames.has(norm(t)));
  const rest = tags.filter((t) => !refuserNames.has(norm(t)));
  const others = refusers.filter((r) => !r.username || !tagNorms.has(norm(r.username)));
  const show = (t) => escapeHtml(formatCommunityTag(t));
  const lines = [`❌ Не могут: ${no.length} из ${tags.length}${no.length ? ` — ${no.map(show).join(', ')}` : ''}`];
  if (others.length) {
    lines.push(`❌ Также не могут: ${others.map((r) => escapeHtml(r.username ? `@${r.username}` : r.name)).join(', ')}`);
  }
  lines.push(`Ещё не отметились: ${rest.length ? rest.map(show).join(', ') : '—'}`);
  return lines.join('\n');
}

// One line: shared date when AZ and MSK fall on the same day, otherwise each
// zone with its own date (same convention as the Sunday announce).
function hostReminderTimeLine(e) {
  const mskD = mskDate(e);
  const az = formatRange24h(e.azStartMin, e.azEndMin);
  const msk = formatRange24h(e.mskStartMin, e.mskEndMin);
  if (mskD.getTime() === e.date.getTime()) return `🕒 ${formatDDMM(e.date)} · AZ ${az} · MCK ${msk}`;
  return `🕒 AZ (<b>${formatDDMM(e.date)}</b>): ${az} · MCK (<b>${formatDDMM(mskD)}</b>): ${msk}`;
}

function buildHostReminderMessage(events, { tags = [], refusals = [], test = false } = {}) {
  const many = events.length !== 1;
  const en = many
    ? '🙏 Friendly reminder: the broadcasts below are in 2 days and still need a host!'
    : '🙏 Friendly reminder: the broadcast below is in 2 days and still needs a host!';
  const ru = many
    ? '🙏 Дружеское напоминание: этим эфирам осталось 2 дня, а хост ещё не назначен!'
    : '🙏 Дружеское напоминание: этому эфиру осталось 2 дня, а хост ещё не назначен!';

  const parts = [];
  if (test) parts.push('🧪 ТЕСТ: эфиры ниже на самом деле не через 2 дня, это пример формата.');
  parts.push(`${en}\n${ru}`);
  events.forEach((e, i) => {
    const lines = [formatProgramNameHtml(e.tabName, e.tabUrl, false), hostReminderTimeLine(e)];
    const counter = refusalCounterRu(refusals[i], tags);
    if (counter) lines.push(counter);
    parts.push(lines.join('\n'));
  });
  if (tags.length > 0) parts.push(mainTags(tags).map((t) => escapeHtml(formatCommunityTag(t))).join(' '));
  return parts.join('\n\n');
}

// Per event: full-width "take it" URL button to its own tab, then a
// full-width "can't" callback button (hr:<index in this message>).
function buildHostReminderKeyboard(events) {
  const rows = [];
  events.forEach((e, i) => {
    const when = sundayButtonWhen(e);
    if (e.tabUrl) rows.push([{ text: `✅ Беру · ${when}`, url: e.tabUrl }]);
    rows.push([{ text: `❌ Не могу · ${when}`, callback_data: `hr:${i}` }]);
  });
  return rows;
}

// JSON-safe copies so a sent reminder can be re-rendered on every button
// press without re-reading the spreadsheet.
function snapshotEvent(e) {
  return {
    tabName: e.tabName,
    title: e.title,
    tabUrl: e.tabUrl,
    date: e.date.toISOString(),
    azStartMin: e.azStartMin,
    azEndMin: e.azEndMin,
    mskStartMin: e.mskStartMin,
    mskStartDayOffset: e.mskStartDayOffset,
    mskEndMin: e.mskEndMin,
    mskEndDayOffset: e.mskEndDayOffset,
    hasHost: false,
    host: '',
  };
}

function reviveEvent(s) {
  return { ...s, date: new Date(s.date) };
}

// Unstaffed events whose AZ calendar date is exactly `daysAhead` days after
// today's Bali date (the project-wide "today").
async function findHostReminderEvents(now = new Date(), daysAhead = 2) {
  const bali = baliNow(now);
  const target = new Date(Date.UTC(bali.getUTCFullYear(), bali.getUTCMonth(), bali.getUTCDate() + daysAhead));
  const { events, failedTabs } = await collectWeekEvents({ start: target, end: target });
  return { target, events: events.filter((e) => !e.hasHost), failedTabs };
}

// Test data only: the next few real unstaffed, not-yet-started events
// (current + next week), to show the reminder format when nothing is
// actually 2 days out.
async function findSampleUnstaffedEvents(now = new Date(), limit = 3) {
  const cur = getCurrentWeekRange(now);
  const next = getNextWeekRange(now);
  const { events } = await collectWeekEvents({ start: cur.start, end: next.end });
  return events.filter((e) => !e.hasHost && !isPastAzStart(e, now)).slice(0, limit);
}

// ---- /weekly — restored old bilingual format ----
// (Elena kept /weekly in the old format; the new compact one above is for
// the Sunday auto-announce and /следующая_неделя.) One deliberate change from the original,
// pre-"new format" version: the per-event listing near the bottom now
// shows ONLY events still missing a host (`missing`), not every event in
// the range — Elena asked for this explicitly on top of the revert.
// Breakdown counts at the top still cover every event, same as always.

function weeklyHostLineEn(e) {
  if (e.hasHost) {
    const co = e.coHost ? `, Co-Host: ${escapeHtml(e.coHost)}` : '';
    return `👤 Host: ${escapeHtml(e.host)}${co}`;
  }
  return '👤 Host: volunteer needed 🙏';
}

function weeklyHostLineRu(e) {
  if (e.hasHost) {
    const co = e.coHost ? `, Ко-хост: ${escapeHtml(e.coHost)}` : '';
    return `👤 Хост: ${escapeHtml(e.host)}${co}`;
  }
  return '👤 Хост: нужен волонтёр 🙏';
}

function weeklyEventBlockEn(e) {
  return [
    formatProgramNameHtml(programLine(e.tabName, e.title), e.tabUrl, e.hasHost),
    `🕒 Arizona: ${formatMonthDayEn(e.date)}, ${formatRange12h(e.azStartMin, e.azEndMin)}`,
    `🕒 Moscow: ${formatMonthDayEn(mskDate(e))}, ${formatRange24h(e.mskStartMin, e.mskEndMin)}`,
    weeklyHostLineEn(e),
  ].join('\n');
}

function weeklyEventBlockRu(e) {
  return [
    formatProgramNameHtml(programLine(e.tabName, e.title), e.tabUrl, e.hasHost),
    `🕒 Аризона: ${formatMonthDayRu(e.date)}, ${formatRange24h(e.azStartMin, e.azEndMin)}`,
    `🕒 Москва: ${formatMonthDayRu(mskDate(e))}, ${formatRange24h(e.mskStartMin, e.mskEndMin)}`,
    weeklyHostLineRu(e),
  ].join('\n');
}

function tabBreakdownEn(events) {
  const order = [];
  const counts = new Map();
  const missing = new Map();
  for (const e of events) {
    if (!counts.has(e.tabName)) {
      counts.set(e.tabName, 0);
      missing.set(e.tabName, false);
      order.push(e.tabName);
    }
    counts.set(e.tabName, counts.get(e.tabName) + 1);
    if (!e.hasHost) missing.set(e.tabName, true);
  }
  return order
    .map((name, i) => {
      const isLast = i === order.length - 1;
      const alert = missing.get(name) ? '‼️ ' : '';
      return `${alert}${counts.get(name)} from ${escapeHtml(name)}${isLast ? '.' : ','}`;
    })
    .join('\n');
}

function tabBreakdownRu(events) {
  const order = [];
  const counts = new Map();
  const missing = new Map();
  for (const e of events) {
    if (!counts.has(e.tabName)) {
      counts.set(e.tabName, 0);
      missing.set(e.tabName, false);
      order.push(e.tabName);
    }
    counts.set(e.tabName, counts.get(e.tabName) + 1);
    if (!e.hasHost) missing.set(e.tabName, true);
  }
  return order
    .map((name, i) => {
      const isLast = i === order.length - 1;
      const alert = missing.get(name) ? '‼️ ' : '';
      return `${alert}${counts.get(name)} — ${escapeHtml(name)}${isLast ? '.' : ','}`;
    })
    .join('\n');
}

function warningBlockEn(missing) {
  if (missing.length === 0) return '';
  const items = missing
    .map(
      (e) =>
        `${escapeHtml(e.tabName)},\nArizona: ${formatMonthDayEn(e.date)}, ${formatPoint12h(e.azStartMin)},\nMoscow: ${formatMonthDayEn(mskDate(e))}, ${formatPoint24h(e.mskStartMin)}.`
    )
    .join('\n\n');
  return `⚠️ ${enMissingHeader(missing.length)}\n${items}`;
}

function warningBlockRu(missing) {
  if (missing.length === 0) return '';
  const items = missing
    .map(
      (e) =>
        `${escapeHtml(e.tabName)},\nАризона: ${formatMonthDayRu(e.date)}, ${formatPoint24h(e.azStartMin)},\nМосква: ${formatMonthDayRu(mskDate(e))}, ${formatPoint24h(e.mskStartMin)}.`
    )
    .join('\n\n');
  return `⚠️ ${ruMissingHeader(missing.length)}\n${items}`;
}

function ctaLineEn(missing) {
  if (missing.length === 0) return '';
  if (missing.length === 1) {
    const e = missing[0];
    const label = escapeHtml(sessionLabel(e.title) || e.tabName);
    return `If anyone can host ${label} (${formatMonthDayShortEn(e.date)}) — please sign up via the link below 🙏`;
  }
  return 'If anyone can host one of the sessions above — please sign up via the link below 🙏';
}

function ctaLineRu(missing) {
  if (missing.length === 0) return '';
  if (missing.length === 1) {
    const e = missing[0];
    const label = escapeHtml(sessionLabel(e.title) || e.tabName);
    return `Если кто-то может провести «${label}» (${formatMonthDayRu(e.date)}) — пожалуйста, запишитесь по ссылке ниже 🙏`;
  }
  return 'Если вы можете провести одну из сессий выше — пожалуйста, запишитесь по ссылке ниже 🙏';
}

function buildWeeklyMessage(events, range, { failedTabs = [], now = new Date(), tags = [] } = {}) {
  // Only this "missing" set is shown in the per-event listing below
  // (Elena's explicit ask) — the breakdown counts above it still cover
  // every event, unchanged from before.
  const missing = events.filter((e) => !e.hasHost && !isPastAzStart(e, now));
  const rangeEn = formatWeekRangeEn(range.start, range.end);
  const rangeRu = formatWeekRangeRu(range.start, range.end);
  const scheduleLabelEn = 'Zoom broadcast schedule for this week';
  const scheduleLabelRu = 'Расписание Zoom-эфиров на эту неделю';

  const enSectionParts = ['📝', 'Precious Angels 🪽', '', 'Wishing everyone kindness and enlightenment in this life 💎', ''];
  const ruSectionParts = ['📝', 'Дорогие Ангелы 🪽', '', 'Желаем всем доброты и просветления в этой жизни 💎', ''];

  if (failedTabs.length > 0) {
    enSectionParts.push('', partialDataWarningEn(failedTabs));
    ruSectionParts.push('', partialDataWarningRu(failedTabs));
  }

  if (events.length === 0) {
    enSectionParts.push(scheduleLabelEn, rangeEn, '', 'No sessions scheduled this week.');
    ruSectionParts.push(scheduleLabelRu, rangeRu, '', 'На этой неделе нет запланированных сессий.');
  } else {
    enSectionParts.push(
      scheduleLabelEn,
      rangeEn,
      '',
      `In total, ${events.length} broadcast${events.length === 1 ? '' : 's'} this week:`,
      '',
      tabBreakdownEn(events)
    );
    ruSectionParts.push(
      scheduleLabelRu,
      rangeRu,
      '',
      `Всего на этой неделе ${events.length} ${ruBroadcastWord(events.length)}:`,
      '',
      tabBreakdownRu(events)
    );

    if (missing.length > 0) {
      enSectionParts.push('', warningBlockEn(missing));
      ruSectionParts.push('', warningBlockRu(missing));
    }

    if (missing.length > 0) {
      enSectionParts.push('', missing.map(weeklyEventBlockEn).join('\n\n'));
      ruSectionParts.push('', missing.map(weeklyEventBlockRu).join('\n\n'));
      enSectionParts.push('', ctaLineEn(missing));
      ruSectionParts.push('', ctaLineRu(missing));
    }
  }

  enSectionParts.push('', 'If anyone has any changes or needs help, please let us know in advance. 💛');
  ruSectionParts.push('', 'Если у кого-то есть изменения или нужна помощь — пожалуйста, сообщите заранее. 💛');

  const enSection = enSectionParts.join('\n');
  const ruSection = ruSectionParts.join('\n');

  const parts = [enSection, '---', ruSection];
  if (missing.length > 0 && tags.length > 0) {
    parts.push(mainTags(tags).map((t) => escapeHtml(formatCommunityTag(t))).join(' '));
  }

  return parts.join('\n\n');
}

// Manual /weekly — same "current week" range as /check, always the week
// containing today's Bali date, regardless of what day it's run on.
async function generateWeeklyReport(now = new Date()) {
  const range = getCurrentWeekRange(now);
  const { events, failedTabs, debugCounts } = await collectWeekEvents(range);
  const tags = loadCommunityTags();
  const text = buildWeeklyMessage(events, range, { failedTabs, now, tags });
  return { text, range, totalEvents: events.length, failedTabs, debug: formatDebugCounts(debugCounts, range), extraTexts: tagLineIsLast(text, tags) ? extraTagMessages(tags) : [] };
}

// Tracks the Bali calendar date /weekly was last auto-sent on Sunday
// morning, so the every-5-minutes cron tick (see index.js) only fires once
// per Sunday even though it checks well past WEEKLY_ANNOUNCE_HOUR all day.
const WEEKLY_ANNOUNCE_STATE_PATH = process.env.WEEKLY_ANNOUNCE_STATE_PATH || '/data/weekly_announce_state.json';

function getWeeklyAnnounceLastSentDate() {
  try {
    return JSON.parse(fs.readFileSync(WEEKLY_ANNOUNCE_STATE_PATH, 'utf8')).lastSentDate || null;
  } catch {
    return null;
  }
}

function markWeeklyAnnounceSent(dateStr) {
  fs.mkdirSync(path.dirname(WEEKLY_ANNOUNCE_STATE_PATH), { recursive: true });
  const tmpPath = `${WEEKLY_ANNOUNCE_STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify({ lastSentDate: dateStr }, null, 2));
  fs.renameSync(tmpPath, WEEKLY_ANNOUNCE_STATE_PATH);
}

// Who holds an active ✅ reservation for an event, from the announce cards
// (set by cardButtons.js, which owns that state; report.js can't import it —
// circular). Returns the user object or null.
let reservationLookup = () => null;

function setReservationLookup(fn) {
  reservationLookup = typeof fn === 'function' ? fn : () => null;
}

async function generateCheckReport(now = new Date()) {
  const range = getCurrentWeekRange(now);
  const { events, failedTabs, debugCounts } = await collectWeekEvents(range);
  const tags = loadCommunityTags();
  const text = buildCheckMessage(events, range, tags, failedTabs, now, { compact: true, reservedOf: (e) => reservationLookup(e) });
  return { text, range, totalEvents: events.length, failedTabs, debug: formatDebugCounts(debugCounts, range), extraTexts: tagLineIsLast(text, tags) ? extraTagMessages(tags) : [] };
}

// Same Bali-week logic as /check and /weekly (see getCurrentWeekRange
// above) — kept as a named alias so the periodic auto-check's intent ("this
// week, Bali-relative") stays self-documenting at the call site.
const getCurrentWeekRangeBali = getCurrentWeekRange;

// Which tabs the DAILY diff-check watches — deliberately a separate,
// short-listed file from tabs-config.json (used by /weekly and /check),
// since Elena is still confirming with her team whether a couple of tabs
// that do have dated events should ever be host-monitored at all. Only she
// adds to this list.
const DAILY_CHECK_TABS_PATH = path.join(__dirname, 'daily-check-tabs.json');

function loadDailyCheckTabs() {
  try {
    return JSON.parse(fs.readFileSync(DAILY_CHECK_TABS_PATH, 'utf8'));
  } catch {
    return [];
  }
}

// Snapshot of the monitored tabs' current-week events (just host name +
// whether one's assigned, keyed by tab+date+start-time) — persisted on the
// Railway Volume so day N's run can be compared against day N-1's, the same
// pattern verse/progress.js uses for its own state.
const HOST_DIFF_STATE_PATH = process.env.HOST_DIFF_STATE_PATH || '/data/host_diff_state.json';

function readDiffState() {
  try {
    return JSON.parse(fs.readFileSync(HOST_DIFF_STATE_PATH, 'utf8'));
  } catch {
    return { lastRunDate: null, events: {} };
  }
}

function writeDiffState(state) {
  fs.mkdirSync(path.dirname(HOST_DIFF_STATE_PATH), { recursive: true });
  const tmpPath = `${HOST_DIFF_STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2));
  fs.renameSync(tmpPath, HOST_DIFF_STATE_PATH);
}

function getHostDiffLastRunDate() {
  return readDiffState().lastRunDate;
}

// Date + start time alone (not the host) — stable identity for the same
// physical SLOT across two different days' snapshots. Deliberately changes
// when a session is rescheduled (that's how a reschedule gets noticed at
// all — see stableIdentity below for the identity that survives it).
function eventKey(e) {
  return `${e.tabName}::${e.date.toISOString().slice(0, 10)}::${e.azStartMin}`;
}

// Identity for the same CLASS across a reschedule — tab + session label
// (title with its trailing "(Mon DD, YYYY)" stripped, same helper /check's
// programLine uses), deliberately excluding date/time so it survives a
// date or time change. Returns null for a blank title (an unnamed slot):
// matching those on title alone would be a coin flip if more than one
// exists on the same tab in the same week, so a blank-titled slot's
// reschedule is just seen as one vanishing and a new one appearing,
// same as before this feature.
function stableIdentity(tabName, title) {
  const label = sessionLabel(title);
  return label ? `${tabName}::${label}` : null;
}

// Reconstructs a diffStamp-compatible pseudo-event from a snapshot entry's
// stored dateISO/azStartMin, so the "was" side of a reschedule notice can
// reuse the exact same AZ/MSK formatting as the "now" side.
function pseudoEventFromSnapshot(dateISO, azStartMin) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const msk = deriveMsk(azStartMin);
  return { date, azStartMin, mskStartMin: msk.min, mskStartDayOffset: msk.dayOffset };
}

function diffStampRu(e) {
  return `Аризона: ${formatMonthDayRu(e.date)}, ${formatPoint24h(e.azStartMin)}, Москва: ${formatMonthDayRu(mskDate(e))}, ${formatPoint24h(e.mskStartMin)}`;
}

function diffStampEn(e) {
  return `Arizona: ${formatMonthDayEn(e.date)}, ${formatPoint12h(e.azStartMin)}, Moscow: ${formatMonthDayEn(mskDate(e))}, ${formatPoint12h(e.mskStartMin)}`;
}

function timeChangeHostNoticeEn(e, prevPseudo) {
  return [
    `👤 ${escapeHtml(e.host)}, the time for this broadcast has changed.`,
    `Was: ${diffStampEn(prevPseudo)}`,
    `Now: ${diffStampEn(e)}`,
    'Please confirm you can still host at the new time, or let us know if we need to find a replacement 🙏',
  ].join('\n');
}

function timeChangeHostNoticeRu(e, prevPseudo) {
  return [
    `👤 ${escapeHtml(e.host)}, время этого эфира изменилось.`,
    `Было: ${diffStampRu(prevPseudo)}`,
    `Стало: ${diffStampRu(e)}`,
    'Пожалуйста, подтвердите, что сможете вести в новое время, или дайте знать, если нужно найти замену 🙏',
  ].join('\n');
}

// Group-facing text for a rescheduled event that already has a host —
// same EN-then-RU convention as /check's buildCheckMessage.
function buildTimeChangeHostNotice(e, prevPseudo) {
  return [timeChangeHostNoticeEn(e, prevPseudo), timeChangeHostNoticeRu(e, prevPseudo)].join('\n\n');
}

// Group-facing thank-you when a previously-empty Host cell got filled in
// (someone signed themselves up directly in the sheet) — same
// EN-then-RU, escape-everything convention as the rest of this file.
// formatCommunityTag(e.host) reuses the exact same "@ if missing" rule
// already applied to community-tags.json entries, since a sheet's Host
// cell is exactly as likely to be a bare display name as a real
// username.
function thankYouHostEn(e) {
  const tag = escapeHtml(formatCommunityTag(e.host));
  const what = escapeHtml(programLine(e.tabName, e.title));
  return `🙏 ${tag}, thank you so much for stepping up to host ${what} (${formatMonthDayEn(e.date)})! This is such precious, positive karma — you're helping the whole community access the teachings. Deeply grateful for your service 💛`;
}

function thankYouHostRu(e) {
  const tag = escapeHtml(formatCommunityTag(e.host));
  const what = escapeHtml(programLine(e.tabName, e.title));
  return `🙏 ${tag}, огромное спасибо, что взяли на себя хостинг «${what}» (${formatMonthDayRu(e.date)})! Это очень ценные, добрые семена — вы помогаете всей общине получить доступ к учениям. Благодарны за ваше служение от всего сердца 💛`;
}

function buildThankYouHostMessage(e) {
  return [thankYouHostEn(e), thankYouHostRu(e)].join('\n\n');
}

// Separate "everything's covered" celebration — only fires alongside a
// thank-you (see runDailyHostDiffCheck), never on its own, and never
// merged into the same text: Elena asked for two distinct pastable
// messages, not one combined one.
function buildAllCoveredMessage(range) {
  const rangeEn = formatWeekRangeEn(range.start, range.end);
  const rangeRu = formatWeekRangeRu(range.start, range.end);
  const en = `🎉 Hooray! All broadcasts for ${rangeEn} are now fully covered with hosts! Thank you, everyone, for your generous service 💛🙏`;
  const ru = `🎉 Ура! Все эфиры на неделю ${rangeRu} теперь полностью закрыты хостами! Благодарим всех за щедрое служение 💛🙏`;
  return [en, ru].join('\n\n');
}

// Daily background diff-check (see index.js for the 9:00-Bali schedule) —
// only looks at the tabs in daily-check-tabs.json, only the current (Bali)
// week, and only ever DMs Elena when something actually changed since the
// last run: a previously-assigned host went missing, or a session that
// wasn't in yesterday's snapshot showed up. No news, no message — unlike
// /check, which always answers because she's the one asking.
async function runDailyHostDiffCheck(now = new Date(), { updateLastRunDate = false } = {}) {
  const config = loadConfig();
  const monitoredGids = new Set(loadDailyCheckTabs().map((t) => t.gid));
  const monitoredTabs = config.tabs.filter((t) => monitoredGids.has(t.gid));
  const range = getCurrentWeekRangeBali(now);

  const allEvents = [];
  const failedTabs = [];
  const failedTabNames = new Set();

  const results = await fetchAllTabEvents(config.spreadsheetId, monitoredTabs);
  for (const { tab, events, error } of results) {
    if (error) {
      failedTabs.push(`${tab.name}: ${error.message}`);
      failedTabNames.add(tab.name);
      continue;
    }
    allEvents.push(...events.filter((e) => inRange(e.date, range.start, range.end)));
  }

  const currentByKey = new Map(allEvents.map((e) => [eventKey(e), e]));
  const prevState = readDiffState();
  // Snapshot entries of excluded programs (Pramana etc.) from before the rule
  // was fixed are dropped: they must neither read as "vanished" nor re-appear.
  const prevEvents = Object.fromEntries(Object.entries(prevState.events || {}).filter(([, v]) => !isExcludedProgramEvent(String((v && v.title) || ''), String((v && v.tabName) || ''))));

  // Vanished-by-identity: yesterday's snapshot entries whose exact key
  // (tab+date+start-time) no longer exists today, indexed by their
  // reschedule-proof identity (tab+session-label) so a "new" key below can
  // be matched back to the slot it moved from, rather than reported as an
  // unrelated brand-new event with no explanation for the one that vanished.
  // Entries belonging to a tab that failed to load THIS run are excluded
  // entirely — an absence caused by a fetch failure is not evidence the
  // class disappeared or the host removed themselves, and must never be
  // read as either.
  const vanishedByIdentity = new Map();
  for (const [key, prev] of Object.entries(prevEvents)) {
    if (failedTabNames.has(prev.tabName)) continue;
    if (currentByKey.has(key)) continue;
    const id = stableIdentity(prev.tabName, prev.title || '');
    if (id) vanishedByIdentity.set(id, prev);
  }

  const hostRemoved = [];
  const hostFilled = [];
  const newEvents = [];
  const timeChanged = [];
  for (const [key, e] of currentByKey) {
    const prev = prevEvents[key];
    if (prev) {
      if (prev.hasHost && !e.hasHost) {
        hostRemoved.push({ event: e, previousHost: prev.host });
      } else if (!prev.hasHost && e.hasHost) {
        hostFilled.push(e);
      }
      continue;
    }

    const id = stableIdentity(e.tabName, e.title);
    const moved = id && vanishedByIdentity.get(id);
    if (moved) {
      timeChanged.push({ event: e, prev: moved });
      vanishedByIdentity.delete(id);
    } else {
      newEvents.push(e);
    }
  }

  const snapshot = {};
  // Carry forward every entry belonging to a tab that failed to load this
  // run, exactly as it was — see the vanishedByIdentity comment above. This
  // keeps tomorrow's comparison accurate once that tab loads successfully
  // again, instead of the failed tab's whole prior state being dropped.
  for (const [key, prev] of Object.entries(prevEvents)) {
    if (failedTabNames.has(prev.tabName)) snapshot[key] = prev;
  }
  for (const [key, e] of currentByKey) {
    snapshot[key] = {
      host: e.host,
      hasHost: e.hasHost,
      title: e.title,
      tabName: e.tabName,
      dateISO: e.date.toISOString().slice(0, 10),
      azStartMin: e.azStartMin,
    };
  }
  // Only the real scheduled run (updateLastRunDate: true, see
  // checkAndRunDailyHostDiff in index.js) is allowed to move the comparison
  // baseline forward. A manual preview (/автопроверка, updateLastRunDate:
  // false) must NOT persist `snapshot` here even though it already computed
  // one above to diff against — writing it would silently replace
  // yesterday's real baseline with "whatever the schedule looks like right
  // now", so if a change (e.g. a host disappearing) happened between the
  // last scheduled run and a same-day manual check, that manual write erases
  // the evidence and the next scheduled run finds nothing to report. This
  // is exactly how a real reschedule/host-removal went undetected before.
  if (updateLastRunDate) {
    writeDiffState({
      lastRunDate: baliNow(now).toISOString().slice(0, 10),
      events: snapshot,
    });
  }

  // "Silence if nothing changed" applies ONLY when there's neither a host
  // removal, nor a fill-in, nor a new event, nor a reschedule, AND every
  // tab actually loaded — as soon as any one of these shows up, Elena gets
  // a message no matter what, even if e.g. a new event already has a host
  // assigned (in that case it's purely informational: the 🆕 line below,
  // nothing more). Do not add an `e.hasHost` check here. Partial data is
  // the fifth reason to break silence: silence normally means "confirmed
  // no changes", and staying quiet over a tab that simply failed to load
  // would mean the same silence, which she'd read the same way, even
  // though nothing was actually confirmed that day.
  const hasPartialData = failedTabs.length > 0;
  if (
    hostRemoved.length === 0 &&
    hostFilled.length === 0 &&
    newEvents.length === 0 &&
    timeChanged.length === 0 &&
    !hasPartialData
  ) {
    return { text: null, hostRemoved: 0, hostFilled: 0, newEvents: 0, timeChanged: 0, failedTabs };
  }

  const lines = [];
  if (hasPartialData) {
    lines.push(partialDataWarningRu(failedTabs));
  }
  for (const { event: e, previousHost } of hostRemoved) {
    lines.push(
      `⚠️ Хост убрал себя с эфира: ${escapeHtml(programLine(e.tabName, e.title))}, ${diffStampRu(e)}. Был назначен: ${escapeHtml(previousHost)}. Сейчас хост не назначен.`
    );
  }
  // Someone signed themselves up directly in the sheet — a personal
  // thank-you per filled slot (never merged with the "all covered"
  // celebration below, even when both fire on the same run).
  for (const e of hostFilled) {
    lines.push(buildThankYouHostMessage(e));
  }
  for (const e of newEvents) {
    const hostLabel = e.hasHost ? escapeHtml(e.host) : 'не назначен';
    lines.push(`🆕 Новый эфир в расписании: ${escapeHtml(programLine(e.tabName, e.title))}, ${diffStampRu(e)}, хост: ${hostLabel}.`);
  }
  for (const { event: e, prev } of timeChanged) {
    const prevPseudo = pseudoEventFromSnapshot(prev.dateISO, prev.azStartMin);
    lines.push(
      `⏰ Изменилось время эфира: ${escapeHtml(programLine(e.tabName, e.title))}.\nБыло: ${diffStampRu(prevPseudo)}\nСтало: ${diffStampRu(e)}`
    );
    // Host assigned → also give Elena a ready-to-paste group message
    // addressed to that host by name, asking them to reconfirm. No host →
    // nothing more here; the still-open slot already surfaces below via
    // the same "any event missing a host" catch-all /check-style listing.
    if (e.hasHost) {
      lines.push(buildTimeChangeHostNotice(e, prevPseudo));
    }
  }

  // Same "still lacks a host and hasn't already started" set used both to
  // decide whether to append the /check-style recap below AND whether
  // everything is now covered (the two conditions are exact opposites of
  // each other, computed once so they can't drift apart).
  const stillOpen = allEvents.filter((e) => !e.hasHost && !isPastAzStart(e, now));

  // A brand-new or rescheduled event with no host must additionally get
  // Elena the ready-to-paste group announcement — same /check format (EN
  // then RU, "host needed" / "нужен волонтёр"). Gating on "does ANY event
  // this week still lack a host AND hasn't already started" (rather than
  // "is the new/moved event itself unhosted") is deliberate, not an
  // approximation: such an event is always a member of allEvents, so this
  // condition fires for it every time, and it also naturally folds in any
  // other already-open slot so the pasted text reflects the whole week,
  // not just the one session — the past-start exclusion keeps a slot that
  // already happened from both triggering this block pointlessly and (via
  // buildCheckMessage's own identical filter) showing up inside it.
  if (stillOpen.length > 0) {
    const tags = loadCommunityTags();
    lines.push(buildCheckMessage(allEvents, range, tags, [], now));
  }

  // The separate "all covered" celebration — ONLY when a fill-in just
  // happened (hostFilled.length > 0) AND that fill-in was the last open
  // slot this week. Gating on hostFilled, not just "stillOpen is empty",
  // is deliberate: a week that was ALREADY fully covered before today's
  // run must not re-trigger this every single day just because nothing
  // changed — only the actual transition to "now covered" does.
  if (hostFilled.length > 0 && stillOpen.length === 0) {
    lines.push(buildAllCoveredMessage(range));
  }

  return {
    text: lines.join('\n\n'),
    hostRemoved: hostRemoved.length,
    hostFilled: hostFilled.length,
    newEvents: newEvents.length,
    timeChanged: timeChanged.length,
    failedTabs,
  };
}

function chunkMessage(text, maxLen = 3500) {
  const paragraphs = text.split('\n\n');
  const chunks = [];
  let current = '';
  for (const p of paragraphs) {
    const candidate = current ? `${current}\n\n${p}` : p;
    if (candidate.length > maxLen && current) {
      chunks.push(current);
      current = p;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

module.exports = {
  isExcludedProgramEvent,
  extraTagMessages,
  mainTags,
  tagFollowUps,
  THANKS_HELP_LINES,
  EXTRA_TAGS_NOTE,
  loadConfig,
  loadCommunityTags,
  parseCsv,
  findHeaderSegments,
  parseDateFromText,
  parseTimeToMinutes,
  parseTabEvents,
  getCurrentWeekRange,
  getCurrentWeekRangeBali,
  getNextWeekRange,
  collectWeekEvents,
  runDailyHostDiffCheck,
  getHostDiffLastRunDate,
  getWeeklyAnnounceLastSentDate,
  markWeeklyAnnounceSent,
  buildWeeklyMessage,
  sessionRowLink,
  buildWeekCardParts,
  buildHostReminderMessage,
  buildHostReminderKeyboard,
  snapshotEvent,
  reviveEvent,
  findHostReminderEvents,
  findSampleUnstaffedEvents,
  buildCheckMessage,
  generateWeeklyReport,
  generateCheckReport,
  chunkMessage,
  // Pure formatting/date helpers only — no host-tracking business logic —
  // reused by assistance.js so the separate Assistance-tracking feature
  // renders in the same visual language (dates, HTML escaping, the
  // bold+conditional-link program name treatment) without depending on
  // anything host-specific.
  deriveMsk,
  mskDate,
  formatMonthDayEn,
  formatMonthDayRu,
  formatWeekRangeEn,
  formatWeekRangeRu,
  formatRange12h,
  formatRange24h,
  escapeHtml,
  formatCommunityTag,
  isPastAzStart,
  setReservationLookup,
  sundayButtonWhen,
  weekCardDateLine,
  describeDoubt,
  formatProgramNameHtml,
  csvUrl,
  fetchWithTimeout,
  normalize,
  sessionLabel,
  programLine,
};
