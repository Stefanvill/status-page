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
    links: (Array.isArray(s.links) ? s.links : []).map((l) => ({ text: String(l.text), url: String(l.url) })),
    at: s.generatedAt || null,
  };
}

function bullets(text) {
  return text
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
}

// The file grows by one "## YYYY-MM-DD" section per run; show the newest.
function parseSentry(text) {
  const sections = [...text.matchAll(/^## (\d{4}-\d{2}-\d{2})\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
  const last = sections.at(-1);
  if (!last) return { title: "Inga körningar", groups: [], links: [], at: null };
  return { title: last[1], groups: [{ heading: null, items: bullets(last[2]) }], links: [], at: null };
}

function parsePrVakt(text) {
  const header = text.split("\n")[0].replace(/^#\s*/, "");
  return { title: header, groups: [{ heading: null, items: bullets(text) }], links: [], at: null };
}

function readBots(dir) {
  return BOTS.map((bot) => {
    const base = { id: bot.id, label: bot.label, maxAgeHours: bot.maxAgeHours };
    try {
      const file = path.join(dir, bot.file);
      const updatedAt = fs.statSync(file).mtime.toISOString();
      const parsed = bot.parse(fs.readFileSync(file, "utf8"));
      return { ...base, ...parsed, updatedAt: parsed.at || updatedAt };
    } catch (err) {
      return { ...base, error: err.code === "ENOENT" ? "Filen finns inte" : err.message };
    }
  });
}

module.exports = { readBots, parseStandup, parseSentry, parsePrVakt };
