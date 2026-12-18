// Fetches the two GitHub lists: PRs where my review is requested, and my own
// PRs where someone else has acted since I last did.

const GITHUB_GRAPHQL = "https://api.github.com/graphql";

const PR_FIELDS = `
  number
  title
  url
  isDraft
  createdAt
  updatedAt
  repository { nameWithOwner }
  author { login }
  reviewDecision
`;

const REVIEW_REQUESTED_QUERY = `
query($q: String!) {
  search(query: $q, type: ISSUE, first: 100) {
    issueCount
    nodes { ... on PullRequest { ${PR_FIELDS} } }
  }
}`;

const MY_PRS_QUERY = `
query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    issueCount
    nodes {
      ... on PullRequest {
        ${PR_FIELDS}
        mergeable
        commits(last: 20) { nodes { commit { authoredDate committedDate parents { totalCount } author { user { login } } committer { user { login } } statusCheckRollup { state } } } }
        comments(last: 100) {
          nodes { author { __typename login } createdAt url }
        }
        latestReviews(first: 20) {
          nodes { author { __typename login } state submittedAt url body }
        }
        reviews(last: 50) {
          nodes { author { __typename login } state submittedAt url body }
        }
        latestOpinionatedReviews(first: 20) {
          nodes { author { __typename login } state submittedAt url }
        }
        reviewThreads(last: 100) {
          nodes {
            isResolved
            comments(last: 10) {
              nodes { author { __typename login } createdAt url state }
            }
          }
        }
      }
    }
  }
}`;

async function graphql(token, query, variables, fetchImpl = fetch) {
  const res = await fetchImpl(GITHUB_GRAPHQL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "status-page",
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`GitHub svarade ${res.status}${body.message ? `: ${body.message}` : ""}`);
  }
  const messages = (body.errors || []).map((e) => e.message).join("; ");
  // GitHub returns errors for single nodes (e.g. an org with SAML the token is
  // not authorized for) next to the rest of the data; keep that data.
  if (!body.data) throw new Error(`GitHub: ${messages || "inget svar"}`);
  if (messages) console.error("[github]", messages);
  return body.data;
}

function isOther(author, me) {
  if (!author) return false; // deleted ("ghost") user
  if (author.__typename === "Bot") return false;
  return author.login.toLowerCase() !== me.toLowerCase();
}

function summarize(pr) {
  return {
    repo: pr.repository.nameWithOwner,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    author: pr.author ? pr.author.login : "ghost",
    isDraft: pr.isDraft,
    updatedAt: pr.updatedAt,
    reviewDecision: pr.reviewDecision,
  };
}

// GitHub gives commit dates with the author's offset (+01:00) and other
// dates in UTC (Z); as UTC ISO strings they compare correctly as strings.
function utc(iso) {
  return iso ? new Date(iso).toISOString() : iso;
}

function humanLast(thread) {
  return thread.comments.nodes.filter((c) => c.author && c.author.__typename !== "Bot").at(-1);
}

function normalizeTimes(pr) {
  const fix = (nodes, key) => nodes.map((n) => ({ ...n, [key]: utc(n[key]) }));
  return {
    ...pr,
    createdAt: utc(pr.createdAt),
    commits: {
      nodes: pr.commits.nodes.map((n) => ({
        commit: { ...n.commit, authoredDate: utc(n.commit.authoredDate), committedDate: utc(n.commit.committedDate) },
      })),
    },
    comments: { nodes: fix(pr.comments.nodes, "createdAt") },
    latestReviews: { nodes: fix(pr.latestReviews.nodes, "submittedAt") },
    reviews: { nodes: fix(pr.reviews.nodes, "submittedAt") },
    latestOpinionatedReviews: { nodes: fix(pr.latestOpinionatedReviews.nodes, "submittedAt") },
    // My unsubmitted (PENDING) comments are visible to my token but not to anyone else.
    reviewThreads: {
      nodes: pr.reviewThreads.nodes.map((t) => ({
        ...t,
        comments: { nodes: fix(t.comments.nodes.filter((c) => c.state !== "PENDING"), "createdAt") },
      })),
    },
  };
}

// Why a PR of mine is waiting for me, or [] when the ball is not in my court.
// "Since I last acted" = after my latest commit, comment, review or thread reply.
function waitingReasons(pr, me) {
  pr = normalizeTimes(pr);
  const mine = (a) => a && a.login.toLowerCase() === me.toLowerCase();
  const times = [];
  for (const { commit } of pr.commits.nodes) {
    // A merge commit ("Update branch") is not an answer. committedDate counts only
    // when I committed (amend, fixup); a rebase by GitHub keeps only authoredDate.
    const isMerge = commit.parents && commit.parents.totalCount > 1;
    if (isMerge) continue;
    if (mine(commit.author && commit.author.user)) times.push(commit.authoredDate);
    if (mine(commit.committer && commit.committer.user)) times.push(commit.committedDate);
  }
  for (const c of pr.comments.nodes) if (mine(c.author)) times.push(c.createdAt);
  const reviews = pr.latestReviews.nodes.filter((r) => r.state !== "PENDING" && r.submittedAt);
  for (const r of reviews) if (mine(r.author)) times.push(r.submittedAt);
  for (const t of pr.reviewThreads.nodes) {
    for (const c of t.comments.nodes) if (mine(c.author)) times.push(c.createdAt);
  }
  const myLast = times.filter(Boolean).sort().at(-1) || pr.createdAt;

  const reasons = [];

  const opinions = pr.latestOpinionatedReviews.nodes;
  const changes = opinions.filter(
    (r) => r.state === "CHANGES_REQUESTED" && isOther(r.author, me) && r.submittedAt > myLast,
  );
  for (const r of changes) {
    reasons.push({ text: `${r.author.login} begärde ändringar`, url: r.url, at: r.submittedAt });
  }

  const openThreads = pr.reviewThreads.nodes.filter((t) => {
    if (t.isResolved) return false;
    const last = humanLast(t);
    return last && isOther(last.author, me);
  });
  if (openThreads.length) {
    const last = openThreads
      .map(humanLast)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1);
    reasons.push({
      text: `${openThreads.length} olöst${openThreads.length === 1 ? "" : "a"} tråd${openThreads.length === 1 ? "" : "ar"} väntar på svar`,
      url: last.url,
      at: last.createdAt,
    });
  }

  const reviewBodies = pr.reviews.nodes
    .filter((r) => r.state !== "PENDING" && r.submittedAt)
    // CHANGES_REQUESTED already has its own reason; an approval can still ask for something.
    .filter((r) => (r.state === "COMMENTED" || r.state === "APPROVED") && r.body)
    .map((r) => ({ author: r.author, createdAt: r.submittedAt, url: r.url }));
  const newComments = [...pr.comments.nodes, ...reviewBodies]
    .filter((c) => isOther(c.author, me) && c.createdAt > myLast)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (newComments.length) {
    const last = newComments.at(-1);
    reasons.push({
      text: `${newComments.length} ny${newComments.length === 1 ? "" : "a"} kommentar${newComments.length === 1 ? "" : "er"} från ${[...new Set(newComments.map((c) => c.author.login))].join(", ")}`,
      url: last.url,
      at: last.createdAt,
    });
  }

  return reasons;
}

// Who has approved my PR, or [] when it is not approved (yet).
function approvers(pr, me) {
  const opinions = pr.latestOpinionatedReviews.nodes;
  const approvals = opinions.filter((r) => r.state === "APPROVED" && isOther(r.author, me));
  const blocked = opinions.some((r) => r.state === "CHANGES_REQUESTED" && isOther(r.author, me));
  // reviewDecision is null when the repo does not require reviews.
  const approved = pr.reviewDecision === "APPROVED" || (pr.reviewDecision === null && !blocked);
  return approved ? approvals.map((r) => r.author.login) : [];
}

async function fetchGithub({ token, login, orgs = [] }, fetchImpl = fetch) {
  const scope = orgs.length ? " " + orgs.map((o) => `org:${o}`).join(" ") : "";
  const base = `is:pr is:open archived:false${scope}`;

  const [requested, mine] = await Promise.all([
    graphql(token, REVIEW_REQUESTED_QUERY, { q: `${base} review-requested:${login} sort:updated-desc` }, fetchImpl),
    graphql(token, MY_PRS_QUERY, { q: `${base} author:${login} sort:updated-desc` }, fetchImpl),
  ]);

  for (const data of [requested, mine]) {
    if (!data.search) throw new Error("GitHub gav inget sökresultat");
  }
  const prs = (search) => search.nodes.filter((n) => n && n.number);
  const reviewRequested = prs(requested.search).map(summarize);
  const myOpen = prs(mine.search);
  const isCut = (search) => search.issueCount > search.nodes.length;

  const waitingOnMe = myOpen
    .map((pr) => ({ ...summarize(pr), reasons: waitingReasons(pr, login) }))
    .filter((pr) => pr.reasons.length);

  const approvedNotMerged = myOpen
    .map((pr) => ({
      ...summarize(pr),
      approvedBy: approvers(pr, login),
      conflicting: pr.mergeable === "CONFLICTING",
      checks: pr.commits.nodes.at(-1)?.commit.statusCheckRollup?.state || null,
    }))
    .filter((pr) => pr.approvedBy.length || pr.reviewDecision === "APPROVED");

  return {
    reviewRequested,
    waitingOnMe,
    approvedNotMerged,
    // Search results are capped (100 / 50); say so instead of silently cutting.
    reviewTruncated: isCut(requested.search),
    mineTruncated: isCut(mine.search),
  };
}

module.exports = { fetchGithub, waitingReasons, approvers };
