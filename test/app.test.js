const test = require("node:test");
const assert = require("node:assert/strict");
const { waitingReasons, fetchGithub, approvers, prStatus } = require("../src/github");
const { buildFilter, fetchLinear } = require("../src/linear");
const { renderPage, safeUrl, level } = require("../src/render");
const { authorized, loadConfig, createServer } = require("../src/server");
const { readBots, parseSentry, parseStandup, parsePrVakt } = require("../src/bots");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const me = "Stefanvill";
const user = (login) => ({ __typename: "User", login });
const bot = (login) => ({ __typename: "Bot", login });

function pr(overrides = {}) {
  return {
    number: 1,
    title: "T",
    url: "https://github.com/o/r/pull/1",
    isDraft: false,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    repository: { nameWithOwner: "o/r" },
    author: user(me),
    reviewDecision: null,
    commits: { nodes: [{ commit: { authoredDate: "2026-12-05T00:00:00Z", author: { user: { login: me } } } }] },
    comments: { nodes: [] },
    latestReviews: { nodes: [] },
    latestOpinionatedReviews: { nodes: [] },
    reviews: { nodes: [] },
    reviewThreads: { nodes: [] },
    ...overrides,
  };
}

test("a PR nobody has touched is not waiting on me", () => {
  assert.deepEqual(waitingReasons(pr(), me), []);
});

test("changes requested after my last commit is waiting on me", () => {
  const r = waitingReasons(
    pr({ latestOpinionatedReviews: { nodes: [{ author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" }] } }),
    me,
  );
  assert.equal(r.length, 1);
  assert.match(r[0].text, /axel begärde ändringar/);
});

test("changes requested before my newest commit is not waiting on me", () => {
  const r = waitingReasons(
    pr({ latestOpinionatedReviews: { nodes: [{ author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-04T00:00:00Z", url: "u" }] } }),
    me,
  );
  assert.deepEqual(r, []);
});

test("unresolved thread with the last word from someone else is waiting; my reply clears it", () => {
  const thread = (author) => ({ isResolved: false, comments: { nodes: [{ author, createdAt: "2026-12-06T00:00:00Z", url: "t" }] } });
  assert.match(waitingReasons(pr({ reviewThreads: { nodes: [thread(user("axel"))] } }), me)[0].text, /1 olöst tråd/);
  assert.deepEqual(waitingReasons(pr({ reviewThreads: { nodes: [thread(user(me))] } }), me), []);
  assert.deepEqual(waitingReasons(pr({ reviewThreads: { nodes: [{ ...thread(user("axel")), isResolved: true }] } }), me), []);
});

test("new comments count only from humans after my last activity", () => {
  const comments = [
    { author: user("axel"), createdAt: "2026-12-04T00:00:00Z", url: "a" }, // before my commit
    { author: bot("sentry"), createdAt: "2026-12-07T00:00:00Z", url: "b" },
    { author: user("cecilia"), createdAt: "2026-12-07T00:00:00Z", url: "c" },
  ];
  const r = waitingReasons(pr({ comments: { nodes: comments } }), me);
  assert.equal(r.length, 1);
  assert.equal(r[0].text, "1 ny kommentar från cecilia");
  assert.equal(r[0].url, "c");

  const answered = [...comments, { author: user(me), createdAt: "2026-12-08T00:00:00Z", url: "d" }];
  assert.deepEqual(waitingReasons(pr({ comments: { nodes: answered } }), me), []);
});

test("approvers: approved PRs, also where the repo does not require reviews", () => {
  const ok = { author: user("axel"), state: "APPROVED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  const no = { author: user("boxed"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  assert.deepEqual(approvers(pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: { nodes: [ok] } }), me), ["axel"]);
  assert.deepEqual(approvers(pr({ reviewDecision: null, latestOpinionatedReviews: { nodes: [ok] } }), me), ["axel"]);
  assert.deepEqual(approvers(pr({ reviewDecision: null, latestOpinionatedReviews: { nodes: [ok, no] } }), me), []);
  assert.deepEqual(approvers(pr({ reviewDecision: "REVIEW_REQUIRED", latestOpinionatedReviews: { nodes: [ok] } }), me), []);
  // An approval is a status, not something to answer.
  assert.deepEqual(waitingReasons(pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: { nodes: [ok] } }), me), []);
});

test("tab colours: 0 green, 1–3 yellow, 4–7 orange, 8+ red", () => {
  assert.deepEqual([null, 0, 1, 3, 4, 7, 8].map(level), ["unknown", "green", "yellow", "yellow", "orange", "orange", "red"]);
});

test("deleted users (null author) do not crash", () => {
  const r = waitingReasons(pr({ comments: { nodes: [{ author: null, createdAt: "2026-12-09T00:00:00Z", url: "x" }] } }), me);
  assert.deepEqual(r, []);
});

test("fetchGithub searches my PRs and splits waiting from approved", async () => {
  const queries = [];
  const approval = { author: user("axel"), state: "APPROVED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  const fakeFetch = async (_url, opts) => {
    queries.push(JSON.parse(opts.body).variables.q);
    const nodes = [
      pr({ number: 2, comments: { nodes: [{ author: user("axel"), createdAt: "2026-12-09T00:00:00Z", url: "c" }] } }),
      pr({ number: 3 }),
      pr({ number: 4, reviewDecision: "APPROVED", latestOpinionatedReviews: { nodes: [approval] } }),
      {},
    ];
    return { ok: true, json: async () => ({ data: { search: { issueCount: 4, nodes } } }) };
  };
  const out = await fetchGithub({ token: "t", login: me, orgs: ["Dryft-Technologies"] }, fakeFetch);
  assert.deepEqual(queries, ["is:pr is:open archived:false org:Dryft-Technologies author:Stefanvill sort:updated-desc"]);
  assert.deepEqual(out.waitingOnMe.map((p) => p.number), [2]);
  assert.deepEqual(out.approvedNotMerged.map((p) => p.number), [4]);
  assert.equal(out.mineTruncated, false);
});

test("fetchGithub surfaces GraphQL errors", async () => {
  const fakeFetch = async () => ({ ok: true, json: async () => ({ errors: [{ message: "Bad credentials" }] }) });
  await assert.rejects(fetchGithub({ token: "t", login: me }, fakeFetch), /Bad credentials/);
});

test("Linear filter: team + state, and people when given", () => {
  assert.deepEqual(buildFilter({ teamKey: "PRA", stateName: "S", people: [] }), {
    team: { key: { eq: "PRA" } },
    state: { name: { eq: "S" } },
  });
  assert.deepEqual(buildFilter({ teamKey: "PRA", stateName: "S", people: ["C@x.se"] }).or, [
    { creator: { email: { eqIgnoreCase: "C@x.se" } } },
    { assignee: { email: { eqIgnoreCase: "C@x.se" } } },
  ]);
});

test("fetchLinear maps issues and keeps only GitHub PR attachments", async () => {
  const fakeFetch = async (_url, opts) => {
    assert.equal(opts.headers.Authorization, "key");
    return {
      ok: true,
      json: async () => ({
        data: {
          issues: {
            pageInfo: { hasNextPage: true },
            nodes: [{
              identifier: "PRA-1", title: "X", url: "https://linear.app/x", updatedAt: "2026-12-01T00:00:00Z",
              state: { name: "S" }, creator: { name: "Cecilia" }, assignee: null,
              attachments: { nodes: [
                { title: "PR", url: "https://github.com/o/r/pull/5", sourceType: "github" },
                { title: "Slack", url: "https://slack.com/x", sourceType: "slack" },
                { title: "Fake", url: "https://evil.example/?to=github.com/o/r/pull/1", sourceType: "x" },
              ] },
            }],
          },
        },
      }),
    };
  };
  const { issues: out, truncated } = await fetchLinear({ apiKey: "key", teamKey: "PRA", stateName: "S" }, fakeFetch);
  assert.equal(truncated, true);
  assert.equal(out[0].creator, "Cecilia");
  assert.equal(out[0].assignee, null);
  assert.deepEqual(out[0].pullRequests, [{ title: "PR", url: "https://github.com/o/r/pull/5" }]);
});

test("render escapes titles and refuses non-http links", () => {
  const html = renderPage({
    github: { data: { waitingOnMe: [{ repo: "o/r", number: 1, title: "<script>alert(1)</script>", url: "javascript:alert(1)", author: "a", isDraft: false, updatedAt: null, reasons: [] }] }, fetchedAt: "2026-12-01T00:00:00Z" },
    linear: { error: "Linear svarade 401" },
  }, Date.now(), "mine");
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("javascript:"));
  const linearTab = renderPage({ github: {}, linear: { error: "Linear svarade 401" } }, Date.now(), "review");
  assert.ok(linearTab.includes("Kunde inte hämta: Linear svarade 401"));
  assert.equal(safeUrl("https://ok"), "https://ok");
});

test("basic auth", () => {
  const h = (s) => "Basic " + Buffer.from(s).toString("base64");
  assert.equal(authorized(h("x:secret"), "secret"), true);
  assert.equal(authorized(h(":secret"), "secret"), true);
  assert.equal(authorized(h("x:wrong"), "secret"), false);
  assert.equal(authorized(h("secret"), "secret"), false);
  assert.equal(authorized(undefined, "secret"), false);
  assert.equal(authorized("Bearer secret", "secret"), false);
});

test("config reports every missing variable", () => {
  const { missing } = loadConfig({});
  assert.deepEqual(missing, ["STATUS_PASSWORD", "GITHUB_TOKEN", "GITHUB_LOGIN", "LINEAR_API_KEY", "LINEAR_TEAM_KEY", "LINEAR_STATE_NAME"]);
  assert.equal(loadConfig({ REFRESH_SECONDS: "1" }).config.refreshSeconds, 30);
  assert.equal(loadConfig({ REFRESH_SECONDS: "3000000" }).config.refreshSeconds, 86400);
});

test("server: healthz is open, the page needs the password", async () => {
  const { config } = loadConfig({ STATUS_PASSWORD: "pw" });
  const server = createServer(config, { github: {}, linear: {} });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/`)).status, 401);
    const ok = await fetch(`${base}/`, { headers: { Authorization: "Basic " + Buffer.from("u:pw").toString("base64") } });
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /Väntar på mig/);
    const approved = await fetch(`${base}/?tab=approved`, { headers: { Authorization: "Basic " + Buffer.from("u:pw").toString("base64") } });
    assert.match(await approved.text(), /tab unknown active" href="\?tab=approved"/);
  } finally {
    server.close();
  }
});

test("my reply in a review thread or my own review counts as answering", () => {
  const comments = { nodes: [{ author: user("boxed"), createdAt: "2026-12-07T00:00:00Z", url: "c" }] };
  const myReply = { isResolved: false, comments: { nodes: [{ author: user(me), createdAt: "2026-12-08T00:00:00Z", url: "t" }] } };
  assert.deepEqual(waitingReasons(pr({ comments, reviewThreads: { nodes: [myReply] } }), me), []);
  const myReview = { author: user(me), state: "COMMENTED", submittedAt: "2026-12-08T00:00:00Z", url: "r" };
  assert.deepEqual(waitingReasons(pr({ comments, latestReviews: { nodes: [myReview] } }), me), []);
});

test("fetchGithub keeps the data when GitHub reports errors for single nodes", async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      data: { search: { issueCount: 2, nodes: [pr({ number: 7, comments: { nodes: [{ author: user("axel"), createdAt: "2026-12-09T00:00:00Z", url: "c" }] } }), null] } },
      errors: [{ message: "SAML" }],
    }),
  });
  const err = console.error;
  console.error = () => {};
  try {
    const out = await fetchGithub({ token: "t", login: me }, fakeFetch);
    assert.deepEqual(out.waitingOnMe.map((p) => p.number), [7]);
    assert.equal(out.mineTruncated, false); // the null node was withheld, not cut
  } finally {
    console.error = err;
  }
});

test("a failed refresh still shows the last good rows", () => {
  const html = renderPage({
    github: { data: { waitingOnMe: [{ repo: "o/r", number: 1, title: "Kvar", url: "https://x", author: "a", isDraft: false, reasons: [] }] }, fetchedAt: "2026-12-01T00:00:00Z", error: "GitHub svarade 502" },
    linear: {},
  }, Date.parse("2026-12-01T00:10:00Z"), "mine");
  assert.match(html, /Kunde inte hämta: GitHub svarade 502\. Visar data från 10 min sedan/);
  assert.match(html, /Kvar/);
  assert.match(html, /Linear aldrig hämtat/);
});

test("non-numeric PORT and REFRESH_SECONDS fall back to defaults", () => {
  const { config } = loadConfig({ PORT: "x", REFRESH_SECONDS: "2m", LINEAR_PEOPLE: "Cecilia@Dryft.se" });
  assert.equal(config.port, 3000);
  assert.equal(config.refreshSeconds, 120);
  assert.deepEqual(config.linear.people, ["Cecilia@Dryft.se"]);
});

test("a commit someone else pushed does not count as my answer", () => {
  const commits = { nodes: [
    { commit: { authoredDate: "2026-12-05T00:00:00Z", author: { user: { login: me } } } },
    { commit: { authoredDate: "2026-12-08T00:00:00Z", author: { user: { login: "axel" } } } },
  ] };
  const review = { author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  assert.match(waitingReasons(pr({ commits, latestOpinionatedReviews: { nodes: [review] } }), me)[0].text, /begärde ändringar/);
});

test("a pending review of mine does not hide anything; a comment-only review from someone else shows", () => {
  const pending = { author: user(me), state: "PENDING", submittedAt: null, url: "p" };
  const review = { author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  const r = waitingReasons(pr({ latestReviews: { nodes: [pending] }, latestOpinionatedReviews: { nodes: [review] } }), me);
  assert.match(r[0].text, /begärde ändringar/);

  const commented = { author: user("boxed"), state: "COMMENTED", submittedAt: "2026-12-06T00:00:00Z", url: "c", body: "Varför?" };
  const later = { ...commented, submittedAt: "2026-12-06T01:00:00Z", body: "" };
  assert.equal(waitingReasons(pr({ reviews: { nodes: [commented, later] }, latestReviews: { nodes: [later] } }), me)[0].text, "1 ny kommentar från boxed");
});

test("commit times with an offset are compared as real times", () => {
  // 10:00+01:00 is 09:00Z, before the 09:30Z review.
  const commits = { nodes: [{ commit: { authoredDate: "2026-12-05T10:00:00+01:00", author: { user: { login: me } } } }] };
  const review = { author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-05T09:30:00Z", url: "u" };
  assert.match(waitingReasons(pr({ commits, latestOpinionatedReviews: { nodes: [review] } }), me)[0].text, /begärde ändringar/);
});

test("a merge commit of mine (Update branch) is not an answer; an earlier reply in a thread is", () => {
  const review = { author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  const merge = { nodes: [{ commit: { authoredDate: "2026-12-07T00:00:00Z", parents: { totalCount: 2 }, author: { user: { login: me } } } }] };
  assert.equal(waitingReasons(pr({ commits: merge, latestOpinionatedReviews: { nodes: [review] } }), me).length, 1);

  const comments = { nodes: [{ author: user("axel"), createdAt: "2026-12-06T07:00:00Z", url: "c" }] };
  const thread = { isResolved: true, comments: { nodes: [
    { author: user(me), createdAt: "2026-12-06T08:00:00Z", url: "a" },
    { author: user("axel"), createdAt: "2026-12-06T09:00:00Z", url: "b" },
  ] } };
  assert.deepEqual(waitingReasons(pr({ comments, reviewThreads: { nodes: [thread] } }), me), []);
});

test("a pending thread reply of mine and a bot's last word do not close a thread", () => {
  const thread = { isResolved: false, comments: { nodes: [
    { author: user("axel"), createdAt: "2026-12-06T00:00:00Z", url: "a", state: "SUBMITTED" },
    { author: user(me), createdAt: "2026-12-07T00:00:00Z", url: "b", state: "PENDING" },
    { author: bot("coderabbit"), createdAt: "2026-12-08T00:00:00Z", url: "c", state: "SUBMITTED" },
  ] } };
  const r = waitingReasons(pr({ reviewThreads: { nodes: [thread] } }), me);
  assert.match(r[0].text, /1 olöst tråd/);
  assert.equal(r[0].url, "a");
});

test("an amended commit counts from when I committed it; GitHub's rebase does not", () => {
  const review = { author: user("axel"), state: "CHANGES_REQUESTED", submittedAt: "2026-12-06T00:00:00Z", url: "u" };
  const commit = (committer) => ({ nodes: [{ commit: {
    authoredDate: "2026-12-05T00:00:00Z", committedDate: "2026-12-07T00:00:00Z",
    author: { user: { login: me } }, committer: { user: committer },
  } }] });
  assert.deepEqual(waitingReasons(pr({ commits: commit({ login: me }), latestOpinionatedReviews: { nodes: [review] } }), me), []);
  assert.equal(waitingReasons(pr({ commits: commit({ login: "web-flow" }), latestOpinionatedReviews: { nodes: [review] } }), me).length, 1);
});

test("an approval with a written request counts as a new comment", () => {
  const ok = { author: user("axel"), state: "APPROVED", submittedAt: "2026-12-06T00:00:00Z", url: "u", body: "Fixa namnet innan merge" };
  assert.equal(waitingReasons(pr({ reviews: { nodes: [ok] }, latestOpinionatedReviews: { nodes: [ok] } }), me)[0].text, "1 ny kommentar från axel");
});

test("a failing source turns its tabs and the favicon grey, never green", () => {
  const html = renderPage({ github: { error: "GitHub svarade 401" }, linear: { data: { issues: [] }, fetchedAt: "2026-12-01T00:00:00Z" } });
  assert.match(html, /class="tab unknown active"/);
  assert.match(html, /class="tab green" href="\?tab=review"/);
  assert.ok(html.includes(encodeURIComponent("#9ca3af")));
});

test("a PR that is both approved and waiting on me counts once in the title", () => {
  const p = { repo: "o/r", number: 1, title: "T", url: "https://github.com/o/r/pull/1", author: me, isDraft: false, updatedAt: null };
  const html = renderPage({
    github: { data: { waitingOnMe: [{ ...p, reasons: [] }], approvedNotMerged: [{ ...p, approvedBy: [], checks: null }] }, fetchedAt: "2026-12-01T00:00:00Z" },
    linear: {},
  }, Date.now(), "approved");
  assert.match(html, /<title>\(1\) Status<\/title>/);
  assert.match(html, /chip ok">Godkänd</);
});

test("bots: reads standup, the newest Sentry day and PR-vakt; flags a late or missing bot", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-"));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  write("standup/artifact/standup.json", JSON.stringify({
    dateLabel: "Fredag 18 december", generatedAt: "2026-12-18T08:47:00+01:00",
    igar: ["Mergade #1205"], idag: ["#745 har ändringar"], hinder: [],
    links: [{ text: "#1205", url: "https://github.com/o/r/pull/1205" }],
  }));
  write("sentry-forklarare/memory/sentry-forklarade.md", "# Rubrik\n\n## 2026-12-17\n- Gammal\n\n## 2026-12-18\n- DRYFT-1: ny\n- DRYFT-2: ny\n");
  try {
    const [standup, sentry, prvakt] = readBots(dir);
    assert.deepEqual(standup.groups.map((g) => g.heading), ["Igår", "Idag"]);
    assert.equal(standup.updatedAt, "2026-12-18T08:47:00+01:00");
    assert.equal(sentry.title, "2026-12-18");
    assert.deepEqual(sentry.groups[0].items, ["DRYFT-1: ny", "DRYFT-2: ny"]);
    assert.equal(prvakt.error, "Filen finns inte");

    const now = Date.parse("2026-12-18T12:00:00Z");
    const page = renderPage({ github: {}, linear: {}, bots: { data: [standup, sentry, prvakt] } }, now, "bot-standup");
    assert.match(page, /Mergade #1205/);
    assert.match(page, /class="bot-tab ok active"/);
    assert.match(page, /class="bot-tab bad" href="\?tab=bot-prvakt"/);
    const late = renderPage({ github: {}, linear: {}, bots: { data: [standup] } }, Date.parse("2026-12-25T12:00:00Z"), "bot-standup");
    assert.match(late, /Har inte körts enligt schemat/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
  assert.equal(parseSentry("# bara rubrik").title, "Inga körningar");
  const quiet = parseSentry("## 2026-12-17\n- Gammal\n## 2026-12-18 (fredag)\nInga nya ärenden.");
  assert.equal(quiet.title, "2026-12-18");
  assert.deepEqual(quiet.groups[0].items, ["Inga nya ärenden."]);
  assert.deepEqual(parseStandup(JSON.stringify({ generatedAt: "fredag", links: [null, { url: "https://x" }] })).links, [{ text: "https://x", url: "https://x" }]);
});

test("PR-vakt: live status per PR with failing check names, and the bot's note by PR number", () => {
  const head = { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes: [
    { __typename: "CheckRun", name: "tests", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci/1" },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", conclusion: null },
    { __typename: "StatusContext", context: "deploy", state: "ERROR", targetUrl: null },
  ] } } } }] };
  const status = prStatus(pr({ number: 986, repository: { nameWithOwner: "o/r" }, head, mergeable: "CONFLICTING", baseRefName: "master" }), me);
  assert.deepEqual(status.checks.failing.map((f) => f.name), ["tests", "deploy"]);
  assert.equal(status.checks.running, 1);

  const bot = { id: "prvakt", label: "PR-vakt", maxAgeHours: 76, updatedAt: new Date().toISOString(),
    ...parsePrVakt("\uFEFF\n# Senast sett per PR (O/R)\nNot till mig själv.\n- 986 (PRA-125): beröm från katttiger\n- 1205: mergad igår\n- MERGADE: 1205\n") };
  assert.equal(bot.notes[986].text, "beröm från katttiger");
  assert.deepEqual(bot.other, ["MERGADE: 1205"]);

  const html = renderPage({ github: { data: { myOpen: [status] }, fetchedAt: new Date().toISOString() }, linear: {}, bots: { data: [bot] } }, Date.now(), "bot-prvakt");
  assert.match(html, /href="https:\/\/ci\/1"[^>]*>✕ tests</);
  assert.match(html, /✕ deploy/);
  assert.match(html, /Konflikt med master/);
  assert.match(html, /PR-vakt<\/span> beröm från katttiger/);
  assert.match(html, /MERGADE: 1205/);
  assert.match(html, /1205: mergad igår/); // not open any more, so shown below the list

  const red = prStatus(pr({ head: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes: [
    { __typename: "CheckRun", name: "deploy", status: "WAITING", conclusion: null },
  ] } } } }] } }), me);
  assert.equal(red.checks.awaiting, 1);
  assert.equal(red.checks.running, 0);
  const redHtml = renderPage({ github: { data: { myOpen: [red] }, fetchedAt: new Date().toISOString() }, linear: {}, bots: { data: [bot] } }, Date.now(), "bot-prvakt");
  assert.match(redHtml, /chip bad">CI fallerar/);
  assert.match(redHtml, /1 väntar på godkännande/);
});
