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

function section(title, source, emptyText, rows, now, truncated) {
  const notes = [];
  if (source.error) {
    const stale = source.fetchedAt ? ` Visar data från ${ago(source.fetchedAt, now)}.` : "";
    notes.push(`<p class="error">Kunde inte hämta: ${esc(source.error)}.${esc(stale)}</p>`);
  } else if (!source.fetchedAt) {
    notes.push(`<p class="empty">Hämtar…</p>`);
  }
  if (truncated) notes.push(`<p class="empty">Listan är avkortad, det finns fler träffar än som visas.</p>`);
  let list = "";
  if (rows.length) list = `<ul>${rows.join("")}</ul>`;
  else if (source.fetchedAt) list = `<p class="empty">${esc(emptyText)}</p>`;
  const badge = source.fetchedAt ? String(rows.length) : "?";
  return `<section><h2>${esc(title)} <span class="count${source.error ? " stale" : ""}">${esc(badge)}</span></h2>${notes.join("")}${list}</section>`;
}

function prRow(pr, now, extra = "") {
  return `<li>
  <a href="${safeUrl(pr.url)}" target="_blank" rel="noopener noreferrer">${esc(pr.title)}</a>
  ${pr.isDraft ? '<span class="tag">draft</span>' : ""}
  <div class="meta">${esc(pr.repo)}#${esc(pr.number)} · ${esc(pr.author)} · uppdaterad ${esc(ago(pr.updatedAt, now))}</div>
  ${extra}
</li>`;
}

function renderPage(state, now = Date.now()) {
  const gh = state.github || {};
  const lin = state.linear || {};

  const reviewRows = (gh.data?.reviewRequested || []).map((pr) => prRow(pr, now));

  const waitingRows = (gh.data?.waitingOnMe || []).map((pr) =>
    prRow(
      pr,
      now,
      `<ul class="reasons">${pr.reasons
        .map((r) => `<li><a href="${safeUrl(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.text)}</a> <span class="meta">${esc(ago(r.at, now))}</span></li>`)
        .join("")}</ul>`,
    ),
  );

  const linearRows = (lin.data?.issues || []).map(
    (i) => `<li>
  <a href="${safeUrl(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.identifier)} ${esc(i.title)}</a>
  <span class="tag">${esc(i.state)}</span>
  <div class="meta">${esc(i.creator || "okänd")}${i.assignee ? ` → ${esc(i.assignee)}` : ""} · uppdaterad ${esc(ago(i.updatedAt, now))}</div>
  ${i.pullRequests.length ? `<div class="meta">${i.pullRequests.map((p) => `<a href="${safeUrl(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title || p.url)}</a>`).join(" · ")}</div>` : ""}
</li>`,
  );

  return `<!doctype html>
<html lang="sv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<meta name="robots" content="noindex, nofollow">
<title>Status (${reviewRows.length + waitingRows.length + linearRows.length})</title>
<style>
  :root { color-scheme: light dark; --muted: #6b7280; --accent: #2563eb; --bg2: rgba(127,127,127,.08); }
  body { font: 15px/1.45 system-ui, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.4rem; margin-bottom: .2rem; }
  h2 { font-size: 1.1rem; margin: 2rem 0 .5rem; }
  .count { background: var(--accent); color: #fff; border-radius: 999px; padding: 0 .55rem; font-size: .85rem; }
  ul { list-style: none; padding: 0; margin: 0; }
  section > ul > li { background: var(--bg2); border-radius: 8px; padding: .6rem .8rem; margin-bottom: .5rem; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .meta, .empty, .updated { color: var(--muted); font-size: .85rem; }
  .tag { font-size: .75rem; border: 1px solid var(--muted); color: var(--muted); border-radius: 4px; padding: 0 .3rem; margin-left: .3rem; }
  .reasons { margin-top: .3rem; padding-left: 1rem; list-style: disc; }
  .error { color: #dc2626; }
  .count.stale { background: #dc2626; }
</style>
</head>
<body>
<h1>Status</h1>
<div class="updated">GitHub hämtat ${esc(gh.fetchedAt ? ago(gh.fetchedAt, now) : "aldrig")} · Linear hämtat ${esc(lin.fetchedAt ? ago(lin.fetchedAt, now) : "aldrig")} · laddas om varje minut</div>
${section("Väntar på mitt svar", gh, "Inget av dina PR:er väntar på dig.", waitingRows, now, gh.data?.mineTruncated)}
${section("Jag är begärd som granskare", gh, "Inga PR:er väntar på din granskning.", reviewRows, now, gh.data?.reviewTruncated)}
${section(`Linear: ${state.linearTitle || "väntar på review"}`, lin, "Inga ärenden i den statusen.", linearRows, now, lin.data?.truncated)}
</body>
</html>`;
}

module.exports = { renderPage, esc, safeUrl, ago };
