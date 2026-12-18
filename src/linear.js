// Fetches the Linear issues in a given status (e.g. "väntar på review (SV/CH)"),
// optionally only those created by or assigned to given people.

const LINEAR_GRAPHQL = "https://api.linear.app/graphql";

const QUERY = `
query($filter: IssueFilter!) {
  issues(filter: $filter, first: 100, orderBy: updatedAt) {
    pageInfo { hasNextPage }
    nodes {
      identifier
      title
      url
      updatedAt
      state { name }
      creator { name email }
      assignee { name email }
      attachments(first: 10) { nodes { title url sourceType } }
    }
  }
}`;

function buildFilter({ teamKey, stateName, people }) {
  const filter = {
    team: { key: { eq: teamKey } },
    state: { name: { eq: stateName } },
  };
  if (people.length) {
    filter.or = people.flatMap((email) => [
      { creator: { email: { eqIgnoreCase: email } } },
      { assignee: { email: { eqIgnoreCase: email } } },
    ]);
  }
  return filter;
}

async function fetchLinear({ apiKey, teamKey, stateName, people = [] }, fetchImpl = fetch) {
  const res = await fetchImpl(LINEAR_GRAPHQL, {
    method: "POST",
    headers: { Authorization: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { filter: buildFilter({ teamKey, stateName, people }) } }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({}));
  const messages = (body.errors || []).map((e) => e.message).join("; ");
  if (!res.ok) {
    throw new Error(`Linear svarade ${res.status}${messages ? `: ${messages}` : ""}`);
  }
  if (!body.data || !body.data.issues) throw new Error(`Linear: ${messages || "inget svar"}`);
  if (messages) console.error("[linear]", messages);
  const { pageInfo, nodes } = body.data.issues;
  const issues = nodes.map((i) => ({
    identifier: i.identifier,
    title: i.title,
    url: i.url,
    updatedAt: i.updatedAt,
    state: i.state.name,
    creator: i.creator ? i.creator.name : null,
    assignee: i.assignee ? i.assignee.name : null,
    pullRequests: i.attachments.nodes
      .filter((a) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(a.url))
      .map((a) => ({ title: a.title, url: a.url })),
  }));
  return { issues, truncated: pageInfo.hasNextPage };
}

module.exports = { fetchLinear, buildFilter };
