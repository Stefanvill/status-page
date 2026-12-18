// Renders the status page as one self-contained HTML document.

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Only http(s) links are rendered as links; anything else becomes "#".
function safeUrl(url) {
  return /^https?:\/\//i.test(String(url ?? "")) ? esc(url) : "#";
}

function ago(iso, now) {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "nyss";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min sedan`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h sedan`;
  const d = Math.round(h / 24);
  return `${d} d sedan`;
}

// 0 green, 1–3 yellow, 4–7 orange, 8+ red; null (never fetched or failing) grey.
function level(count) {
  if (count === null) return "unknown";
  if (count === 0) return "green";
  if (count <= 3) return "yellow";
  if (count <= 7) return "orange";
  return "red";
}

// Grey ranks above green so the favicon never says all-clear while a source is down.
const LEVEL_ORDER = ["green", "unknown", "yellow", "orange", "red"];
const LEVEL_COLOR = { unknown: "#9ca3af", green: "#16a34a", yellow: "#eab308", orange: "#f97316", red: "#dc2626" };

function link(url, text) {
  return `<a href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
}

function chip(text, kind = "") {
  return `<span class="chip ${kind}">${esc(text)}</span>`;
}

function prRow(pr, now, chips = "", extra = "") {
  return `<li class="row">
  <div class="row-main">
    <div class="row-title">${link(pr.url, pr.title)}</div>
    <div class="meta">${esc(pr.repo)}#${esc(pr.number)} · ${esc(pr.author)} · ${esc(ago(pr.updatedAt, now))}</div>
    ${extra}
  </div>
  <div class="chips">${pr.isDraft ? chip("Draft") : ""}${chips}</div>
</li>`;
}

const CHECKS = {
  SUCCESS: ["CI ok", "ok"],
  FAILURE: ["CI fallerar", "bad"],
  ERROR: ["CI fallerar", "bad"],
  PENDING: ["CI kör", "wait"],
  EXPECTED: ["CI väntar", "wait"],
};

function tabs(state, now) {
  const gh = state.github || {};
  const lin = state.linear || {};
  const ghData = gh.data || {};

  return [
    {
      id: "mine",
      label: "Väntar på mig",
      source: gh,
      truncated: ghData.mineTruncated,
      empty: "Inget av dina PR:er väntar på dig.",
      rows: (ghData.waitingOnMe || []).map((pr) =>
        prRow(
          pr,
          now,
          "",
          `<ul class="reasons">${pr.reasons
            .map((r) => `<li>${link(r.url, r.text)} <span class="meta">${esc(ago(r.at, now))}</span></li>`)
            .join("")}</ul>`,
        ),
      ),
    },
    {
      id: "approved",
      label: "Godkända, ej mergade",
      source: gh,
      truncated: ghData.mineTruncated,
      empty: "Inga godkända PR:er väntar på merge.",
      rows: (ghData.approvedNotMerged || []).map((pr) => {
        const check = CHECKS[pr.checks];
        const chips = [
          chip(pr.approvedBy.length ? `Godkänd av ${pr.approvedBy.join(", ")}` : "Godkänd", "ok"),
          pr.conflicting ? chip("Konflikt", "bad") : "",
          check ? chip(check[0], check[1]) : "",
        ].join("");
        return prRow(pr, now, chips);
      }),
    },
    {
      id: "review",
      label: "Att granska",
      title: state.linearTitle,
      source: lin,
      truncated: lin.data?.truncated,
      empty: "Inga ärenden väntar på review.",
      rows: (lin.data?.issues || []).map(
        (i) => `<li class="row">
  <div class="row-main">
    <div class="row-title">${link(i.url, `${i.identifier} ${i.title}`)}</div>
    <div class="meta">${esc(i.creator || "okänd")}${i.assignee ? ` → ${esc(i.assignee)}` : ""} · ${esc(ago(i.updatedAt, now))}</div>
    ${i.pullRequests.length ? `<div class="meta">${i.pullRequests.map((p) => link(p.url, p.title || p.url)).join(" · ")}</div>` : ""}
  </div>
  <div class="chips">${chip(i.state)}</div>
</li>`,
      ),
    },
  ].map((t) => {
    const count = t.source.fetchedAt ? t.rows.length : null;
    return { ...t, count, level: t.source.error ? "unknown" : level(count) };
  });
}

function panel(tab, now) {
  const { source } = tab;
  const notes = [];
  if (source.error) {
    const stale = source.fetchedAt ? ` Visar data från ${ago(source.fetchedAt, now)}.` : "";
    notes.push(`<p class="notice bad">Kunde inte hämta: ${esc(source.error)}.${esc(stale)}</p>`);
  } else if (!source.fetchedAt) {
    notes.push(`<p class="notice">Hämtar…</p>`);
  }
  if (tab.truncated) notes.push(`<p class="notice">Listan är avkortad, det finns fler träffar än som visas.</p>`);
  let list = "";
  if (tab.rows.length) list = `<ul class="list">${tab.rows.join("")}</ul>`;
  else if (source.fetchedAt) list = `<p class="empty">${esc(tab.empty)}</p>`;
  const heading = tab.title ? `<h2>${esc(tab.title)}</h2>` : "";
  return `<main>${heading}${notes.join("")}${list}</main>`;
}

function botStatus(bot, now) {
  if (bot.error || !bot.updatedAt) return "bad";
  return now - Date.parse(bot.updatedAt) > bot.maxAgeHours * 3600e3 ? "bad" : "ok";
}

function botPanel(bot, now) {
  if (bot.error) return `<main><p class="notice bad">${esc(bot.label)}: ${esc(bot.error)}</p></main>`;
  const late = botStatus(bot, now) === "bad" ? `<p class="notice bad">Har inte körts enligt schemat, senast ${esc(ago(bot.updatedAt, now))}.</p>` : "";
  const groups = bot.groups
    .map(
      (g) => `<section class="bot-group">${g.heading ? `<h3>${esc(g.heading)}</h3>` : ""}<ul class="bot-items">${g.items
        .map((i) => `<li>${esc(i)}</li>`)
        .join("")}</ul></section>`,
    )
    .join("");
  const links = bot.links.length ? `<div class="bot-links">${bot.links.map((l) => link(l.url, l.text)).join("")}</div>` : "";
  return `<main class="bot"><h2>${esc(bot.title)} · uppdaterad ${esc(ago(bot.updatedAt, now))}</h2>${late}${groups || '<p class="empty">Inget att visa.</p>'}${links}</main>`;
}

function ciFailing(pr) {
  return pr.checks.failing.length > 0 || pr.checks.state === "FAILURE" || pr.checks.state === "ERROR";
}

// Most urgent first: waiting on me, broken, blocked by review, then the rest.
function urgency(pr) {
  return (
    (pr.waitingOnMe ? 8 : 0) +
    (ciFailing(pr) || pr.mergeable === "CONFLICTING" ? 4 : 0) +
    (pr.changesBy.length ? 2 : 0) +
    (pr.isDraft ? -1 : 0)
  );
}

function prStatusChips(pr) {
  const c = [];
  if (pr.waitingOnMe) c.push(`<a class="chip wait" href="?tab=mine">Väntar på dig</a>`);
  if (pr.checks.failing.length) {
    for (const f of pr.checks.failing) {
      c.push(safeUrl(f.url) !== "#" ? `<a class="chip bad" href="${safeUrl(f.url)}" target="_blank" rel="noopener noreferrer">✕ ${esc(f.name)}</a>` : chip(`✕ ${f.name}`, "bad"));
    }
  } else if (ciFailing(pr)) c.push(chip("CI fallerar", "bad"));
  else if (pr.checks.running) c.push(chip(`CI kör (${pr.checks.running})`, "wait"));
  else if (pr.checks.state === "SUCCESS") c.push(chip("CI ok", "ok"));
  if (pr.checks.awaiting) c.push(chip(`${pr.checks.awaiting} väntar på godkännande`, "wait"));
  if (pr.mergeable === "CONFLICTING") c.push(chip(`Konflikt med ${pr.base}`, "bad"));
  else if (pr.mergeState === "BEHIND") c.push(chip(`Bakom ${pr.base}`, "wait"));
  else if (pr.mergeable === "UNKNOWN") c.push(chip("Kollar konflikt"));
  if (pr.changesBy.length) c.push(chip(`Ändringar: ${pr.changesBy.join(", ")}`, "bad"));
  else if (pr.approvedBy.length) c.push(chip(`Godkänd av ${pr.approvedBy.join(", ")}`, "ok"));
  else if (!pr.isDraft) c.push(chip("Väntar på review"));
  if (pr.unresolvedThreads) c.push(chip(`${pr.unresolvedThreads} olöst${pr.unresolvedThreads === 1 ? "" : "a"} tråd${pr.unresolvedThreads === 1 ? "" : "ar"}`, "wait"));
  return c.join("");
}

// PR-vakt: live status of every open PR of mine, with the bot's latest note under it.
function prVaktPanel(bot, gh, now) {
  const prs = [...(gh.data?.myOpen || [])].sort((a, b) => urgency(b) - urgency(a));
  const notes = (!bot.error && bot.notes) || {};
  const late = !bot.error && botStatus(bot, now) === "bad" ? `<p class="notice bad">PR-vakt har inte körts enligt schemat, senast ${esc(ago(bot.updatedAt, now))}.</p>` : "";
  const missing = bot.error ? `<p class="notice bad">PR-vakts anteckningar: ${esc(bot.error)}</p>` : "";
  const ghNote = gh.error ? `<p class="notice bad">Kunde inte hämta från GitHub: ${esc(gh.error)}.</p>` : !gh.fetchedAt ? `<p class="notice">Hämtar…</p>` : "";
  // No repo in the bot's heading: match on number alone.
  const sameRepo = (pr) => !bot.repo || pr.repo.toLowerCase() === bot.repo.toLowerCase();
  const shown = new Set();
  const rows = prs.map((pr) => {
    const note = sameRepo(pr) ? notes[pr.number]?.text : null;
    if (note) shown.add(String(pr.number));
    return `<li class="row">
  <div class="row-main">
    <div class="row-title">${link(pr.url, pr.title)}</div>
    <div class="meta">${esc(pr.repo)}#${esc(pr.number)} · ${esc(ago(pr.updatedAt, now))}${pr.isDraft ? " · draft" : ""}</div>
    ${note ? `<div class="note"><span class="note-label">PR-vakt</span> ${esc(note)}</div>` : ""}
  </div>
  <div class="chips">${prStatusChips(pr)}</div>
</li>`;
  });
  const unmatched = Object.entries(notes).filter(([n]) => !shown.has(n)).map(([, v]) => v.line);
  const otherLines = bot.error ? [] : [...unmatched, ...(bot.other || [])];
  const other = otherLines.length ? `<div class="other">${otherLines.map((o) => `<div>${esc(o)}</div>`).join("")}</div>` : "";
  const cut = gh.data?.mineTruncated ? `<p class="notice">Listan är avkortad, det finns fler träffar än som visas.</p>` : "";
  const heading = `<h2>Mina öppna PR:er · GitHub ${esc(gh.fetchedAt ? ago(gh.fetchedAt, now) : "–")} · PR-vakt ${esc(bot.updatedAt ? ago(bot.updatedAt, now) : "–")}</h2>`;
  const list = rows.length ? `<ul class="list">${rows.join("")}</ul>` : gh.fetchedAt ? '<p class="empty">Inga öppna PR:er.</p>' : "";
  return `<main><div class="pad">${heading}</div>${ghNote}${missing}${late}${cut}${list}${other}</main>`;
}

function favicon(worst) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${LEVEL_COLOR[worst]}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function renderPage(state, now = Date.now(), activeId = "mine") {
  const all = tabs(state, now);
  const bots = (state.bots || {}).data || [];
  const activeBot = bots.find((b) => `bot-${b.id}` === activeId);
  const id = activeId === "linear" ? "review" : activeId; // old bookmarks
  const active = activeBot ? null : all.find((t) => t.id === id) || all[0];
  const worst = all.map((t) => t.level).sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b)).at(-1);
  // A PR can be both approved and waiting on me; count it once in the title.
  const ghData = (state.github || {}).data || {};
  const prUrls = new Set([...(ghData.waitingOnMe || []), ...(ghData.approvedNotMerged || [])].map((pr) => pr.url));
  const total = prUrls.size + ((state.linear || {}).data?.issues || []).length;
  const gh = state.github || {};
  const lin = state.linear || {};

  const nav = all
    .map(
      (t) => `<a class="tab ${t.level}${t === active ? " active" : ""}" href="?tab=${t.id}"${t === active ? ' aria-current="page"' : ""}>
  <span class="tab-count">${t.count === null ? "–" : t.count}</span>
  <span class="tab-label"><span class="dot"></span>${esc(t.label)}</span>
</a>`,
    )
    .join("");

  const botNav = bots
    .map((b) => {
      const isActive = b === activeBot;
      return `<a class="bot-tab ${botStatus(b, now)}${isActive ? " active" : ""}" href="?tab=bot-${esc(b.id)}"${isActive ? ' aria-current="page"' : ""}><span class="dot"></span>${esc(b.label)}<span class="bot-age">${esc(b.updatedAt ? ago(b.updatedAt, now) : "–")}</span></a>`;
    })
    .join("");

  return `<!doctype html>
<html lang="sv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<meta name="robots" content="noindex, nofollow">
<link rel="icon" href="${favicon(worst)}">
<title>(${total}) Status</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9; --card: #fff; --text: #111827; --muted: #6b7280; --line: #e5e7eb; --link: #1d4ed8;
    --yellow-text: #a16207;
    --green: ${LEVEL_COLOR.green}; --yellow: ${LEVEL_COLOR.yellow}; --orange: ${LEVEL_COLOR.orange}; --red: ${LEVEL_COLOR.red}; --unknown: ${LEVEL_COLOR.unknown};
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f1115; --card: #171a21; --text: #e5e7eb; --muted: #9ca3af; --line: #262b35; --link: #93b4ff; --yellow-text: var(--yellow); }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  .wrap { max-width: 960px; margin: 0 auto; padding: 32px 20px 64px; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 20px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0; letter-spacing: -.01em; }
  h2 { font-size: 13px; font-weight: 500; color: var(--muted); margin: 0 0 12px; }
  .updated { color: var(--muted); font-size: 12px; }
  nav { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 12px; }
  @media (max-width: 640px) { nav { grid-template-columns: 1fr; } }
  .bots { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 20px; }
  .bots-label { color: var(--muted); font-size: 12px; margin-right: 4px; }
  .bot-tab { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--card); color: var(--text); font-size: 12px; text-decoration: none; }
  .bot-tab:hover { text-decoration: none; border-color: var(--muted); }
  .bot-tab.active { border-color: var(--text); }
  .bot-tab.ok { --c: var(--green); } .bot-tab.bad { --c: var(--red); }
  .bot-age { color: var(--muted); }
  .bot { padding: 16px 18px; }
  .bot h2 { padding: 0; }
  .bot-group h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 14px 0 6px; font-weight: 600; }
  .bot-items { margin: 0; padding-left: 18px; }
  .bot-items li { margin: 4px 0; }
  .pad { padding: 8px 18px 0; } .pad h2 { padding: 0; }
  .note { margin-top: 6px; font-size: 13px; color: var(--text); }
  .note-label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; margin-right: 4px; }
  .other { border-top: 1px solid var(--line); padding: 10px 18px; color: var(--muted); font-size: 12px; }
  a.chip { text-decoration: none; } a.chip:hover { text-decoration: underline; }
  .bot-links { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 14px; font-size: 13px; }
  .tab { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; background: var(--card); border: 1px solid var(--line); border-top: 4px solid var(--c); border-radius: 10px; color: var(--text); text-decoration: none; transition: border-color .15s; }
  .tab:hover { border-color: var(--c); border-top-color: var(--c); }
  .tab.active { border-color: var(--c); box-shadow: 0 0 0 1px var(--c) inset; }
  .tab-count { font-size: 28px; font-weight: 650; line-height: 1.1; color: var(--ct, var(--c)); font-variant-numeric: tabular-nums; }
  .tab-label { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 13px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; }
  .green { --c: var(--green); } .yellow { --c: var(--yellow); --ct: var(--yellow-text); } .orange { --c: var(--orange); } .red { --c: var(--red); } .unknown { --c: var(--unknown); }
  main { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 8px 0; }
  main h2 { padding: 8px 18px 0; }
  .list { list-style: none; margin: 0; padding: 0; }
  .row { display: flex; gap: 16px; justify-content: space-between; align-items: flex-start; padding: 12px 18px; border-top: 1px solid var(--line); }
  .row:first-child { border-top: 0; }
  .row-main { min-width: 0; }
  .row-title a { color: var(--text); font-weight: 500; text-decoration: none; }
  .row-title a:hover { color: var(--link); }
  a { color: var(--link); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .meta { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .reasons { list-style: none; margin: 6px 0 0; padding: 0; font-size: 13px; }
  .reasons li::before { content: "→ "; color: var(--muted); }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; flex: none; max-width: 45%; }
  .chip { font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
  .chip.ok { color: var(--green); border-color: color-mix(in srgb, var(--green) 40%, transparent); }
  .chip.bad { color: var(--red); border-color: color-mix(in srgb, var(--red) 40%, transparent); }
  .chip.wait { color: var(--orange); border-color: color-mix(in srgb, var(--orange) 40%, transparent); }
  .empty { color: var(--muted); padding: 28px 18px; margin: 0; text-align: center; }
  .notice { margin: 8px 18px; padding: 8px 12px; border-radius: 8px; background: color-mix(in srgb, var(--muted) 10%, transparent); color: var(--muted); font-size: 13px; }
  .notice.bad { background: color-mix(in srgb, var(--red) 10%, transparent); color: var(--red); }
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>Status</h1>
  <div class="updated">GitHub ${esc(gh.fetchedAt ? ago(gh.fetchedAt, now) : "aldrig hämtat")} · Linear ${esc(lin.fetchedAt ? ago(lin.fetchedAt, now) : "aldrig hämtat")} · uppdateras varje minut</div>
</header>
<nav>${nav}</nav>
${bots.length ? `<div class="bots"><span class="bots-label">Bottar</span>${botNav}</div>` : ""}
${activeBot ? (activeBot.id === "prvakt" ? prVaktPanel(activeBot, gh, now) : botPanel(activeBot, now)) : panel(active, now)}
</div>
</body>
</html>`;
}

module.exports = { renderPage, esc, safeUrl, ago, level };
