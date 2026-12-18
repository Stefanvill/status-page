// Reads what my Orca bots last wrote (on the same server, mounted read-only).

const fs = require("node:fs");
const path = require("node:path");

// maxAgeHours: older than this and the bot has missed a run. Standup and
// PR-vakt run on weekdays only, so they get room for a weekend.
const BOTS = [
  { id: "standup", label: "Standup", file: "standup/artifact/standup.json", maxAgeHours: 76, parse: parseStandup },
  { id: "sentry", label: "Sentry", file: "sentry-forklarare/memory/sentry-forklarade.md", maxAgeHours: 26, parse: parseSentry },
  { id: "prvakt", label: "PR-vakt", file: "pr-vakt/memory/pr-state.md", maxAgeHours: 76, parse: parsePrVakt },
];

const list = (value) => (Array.isArray(value) ? value.map(String) : []);

function parseStandup(text) {
  const s = JSON.parse(text);
  return {
    title: [s.dateLabel, s.coversLabel && `om ${s.coversLabel}`].filter(Boolean).join(", "),
    groups: [
      { heading: "Igår", items: list(s.igar) },
      { heading: "Idag", items: list(s.idag) },
      { heading: "Hinder", items: list(s.hinder) },
    ].filter((g) => g.items.length),
    links: (Array.isArray(s.links) ? s.links : []).filter((l) => l && l.url).map((l) => ({ text: String(l.text ?? l.url), url: String(l.url) })),
    at: s.generatedAt || null,
  };
}

// Each non-empty line is an item; list markers are dropped, headings skipped.
function lines(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.replace(/^([-*]|\d+\.)\s+/, ""));
}

// The file grows by one "## YYYY-MM-DD" section per run; show the newest.
function parseSentry(text) {
  const sections = [...text.matchAll(/^## (\d{4}-\d{2}-\d{2})[^\n]*(?:\n|$)([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
  const last = sections.at(-1);
  if (!last) return { title: "Inga körningar", groups: [], links: [], at: null };
  return { title: last[1], groups: [{ heading: null, items: lines(last[2]) }].filter((g) => g.items.length), links: [], at: null };
}

function parsePrVakt(text) {
  // The bot rewrites this file on every run: a "# ..." heading, a note to itself,
  // then one "- " line per PR. Only the PR lines are for me.
  const all = text.replace(/^\uFEFF/, "").split("\n");
  const first = all.find((line) => line.startsWith("#")) || "";
  const title = first.replace(/^#+\s*/, "");
  const prs = lines(all.filter((line) => line.startsWith("- ")).join("\n"));
  // "986 (PRA-125): note" → notes[986] = "note"; other lines (closed, merged) stay as is.
  // A numbered line about a PR that is no longer open is moved to "other" when rendering.
  const notes = {};
  const other = [];
  for (const line of prs) {
    const m = /^(\d+)(?:\s*\([^)]*\))?\s*:\s*(.*)$/.exec(line);
    if (m) notes[m[1]] = { text: m[2], line };
    else other.push(line);
  }
  const repo = /\(([\w.-]+\/[\w.-]+)\)/.exec(first)?.[1] || null;
  return { title, groups: [{ heading: null, items: prs }].filter((g) => g.items.length), links: [], at: null, notes, other, repo };
}

function readBots(dir) {
  return BOTS.map((bot) => {
    const base = { id: bot.id, label: bot.label, maxAgeHours: bot.maxAgeHours };
    try {
      const file = path.join(dir, bot.file);
      const updatedAt = fs.statSync(file).mtime.toISOString();
      const parsed = bot.parse(fs.readFileSync(file, "utf8"));
      const at = parsed.at && Number.isFinite(Date.parse(parsed.at)) ? parsed.at : updatedAt;
      return { ...base, ...parsed, updatedAt: at };
    } catch (err) {
      return { ...base, error: err.code === "ENOENT" ? "Filen finns inte" : err.message };
    }
  });
}

module.exports = { readBots, parseStandup, parseSentry, parsePrVakt };
