const http = require("node:http");
const crypto = require("node:crypto");
const { fetchGithub } = require("./github");
const { fetchLinear } = require("./linear");
const { readBots } = require("./bots");
const { renderPage } = require("./render");

function list(value) {
  return (value || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function number(value, fallback) {
  const n = Number(value);
  return value && Number.isFinite(n) ? n : fallback;
}

function loadConfig(env = process.env) {
  const config = {
    port: number(env.PORT, 3000),
    password: env.STATUS_PASSWORD || "",
    refreshSeconds: Math.min(86400, Math.max(30, number(env.REFRESH_SECONDS, 120))),
    github: {
      token: env.GITHUB_TOKEN || "",
      login: env.GITHUB_LOGIN || "",
      orgs: list(env.GITHUB_ORGS),
    },
    botsDir: env.BOTS_DIR || "/bots",
    linear: {
      apiKey: env.LINEAR_API_KEY || "",
      teamKey: env.LINEAR_TEAM_KEY || "",
      stateName: env.LINEAR_STATE_NAME || "",
      people: list(env.LINEAR_PEOPLE),
    },
  };
  const missing = [];
  if (!config.password) missing.push("STATUS_PASSWORD");
  if (!config.github.token) missing.push("GITHUB_TOKEN");
  if (!config.github.login) missing.push("GITHUB_LOGIN");
  if (!config.linear.apiKey) missing.push("LINEAR_API_KEY");
  if (!config.linear.teamKey) missing.push("LINEAR_TEAM_KEY");
  if (!config.linear.stateName) missing.push("LINEAR_STATE_NAME");
  return { config, missing };
}

// Basic auth with any username; compares SHA-256 digests so the comparison
// is constant-time regardless of the input length.
function authorized(header, password) {
  const match = /^Basic (.+)$/i.exec(header || "");
  if (!match) return false;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const given = decoded.slice(decoded.indexOf(":") + 1);
  if (decoded.indexOf(":") < 0) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(password).digest();
  return crypto.timingSafeEqual(a, b);
}

function createState(config) {
  const state = {
    linearTitle: config.linear.stateName,
    github: {},
    linear: {},
    bots: {},
  };

  async function refreshOne(key, fn) {
    try {
      state[key] = { data: await fn(), fetchedAt: new Date().toISOString() };
    } catch (err) {
      // Keep the last good data and show it together with the error.
      state[key] = { ...state[key], error: err.message };
      console.error(`[${key}]`, err.message);
    }
  }

  let running = false;
  async function refresh() {
    if (running) return;
    running = true;
    try {
      await Promise.all([
        refreshOne("github", () => fetchGithub(config.github)),
        refreshOne("linear", () => fetchLinear(config.linear)),
        refreshOne("bots", async () => readBots(config.botsDir)),
      ]);
    } finally {
      running = false;
    }
  }

  return { state, refresh };
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
  "Cache-Control": "no-store",
};

function createServer(config, state) {
  return http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    const path = url.pathname;

    if (path === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
      return;
    }

    if (!authorized(req.headers.authorization, config.password)) {
      res.writeHead(401, { ...SECURITY_HEADERS, "WWW-Authenticate": 'Basic realm="status", charset="UTF-8"' });
      res.end("Inloggning krävs");
      return;
    }

    if (path !== "/" || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end("Hittades inte");
      return;
    }

    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    res.end(req.method === "HEAD" ? undefined : renderPage(state, Date.now(), url.searchParams.get("tab")));
  });
}

if (require.main === module) {
  const { config, missing } = loadConfig();
  if (missing.length) {
    console.error(`Saknar miljövariabler: ${missing.join(", ")}`);
    process.exit(1);
  }
  const { state, refresh } = createState(config);
  refresh();
  setInterval(refresh, config.refreshSeconds * 1000).unref();
  const server = createServer(config, state).listen(config.port, () => {
    console.log(`Lyssnar på :${config.port}, hämtar var ${config.refreshSeconds}:e sekund`);
  });
  // Node as PID 1 in Docker ignores SIGTERM unless handled.
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}

module.exports = { loadConfig, authorized, createServer, createState };
