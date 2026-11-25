// Request guard shared by the local bridges (MT4/MT5 and Binance).
//
// The bridges control a live trading account, so they must only answer the
// local dashboard and local processes. Three layers:
//   1. bind to loopback by default (not reachable from the LAN),
//   2. reject a Host header that is not loopback (DNS-rebinding defence),
//   3. reject any browser request whose Origin is not the dashboard. Browsers
//      always send Origin on cross-origin POSTs, including "simple" text/plain
//      requests that skip the CORS preflight. Requests without Origin come from
//      non-browser local processes (scripts, curl, the Vite proxy for GETs).

const DEFAULT_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const parseList = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);

export const createLocalGuard = (env = {}, { methods = "GET,POST,OPTIONS" } = {}) => {
  const configuredOrigins = parseList(env.BRIDGE_ALLOWED_ORIGINS);
  const allowedOrigins = new Set(configuredOrigins.length ? configuredOrigins : DEFAULT_ORIGINS);
  const extraHosts = new Set(parseList(env.BRIDGE_ALLOWED_HOSTS).map((host) => host.toLowerCase()));
  const bindHost = String(env.BRIDGE_HOST || "127.0.0.1").trim();

  const isHostAllowed = (hostHeader) => {
    if (!hostHeader) return true;
    const host = String(hostHeader).toLowerCase();
    return LOOPBACK_HOST.test(host) || extraHosts.has(host) || extraHosts.has(host.replace(/:\d+$/, ""));
  };

  const check = (req) => {
    if (!isHostAllowed(req.headers.host)) {
      return { ok: false, status: 403, error: "Host not allowed" };
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(String(origin).replace(/\/+$/, ""))) {
      return { ok: false, status: 403, error: "Origin not allowed" };
    }
    if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site" && origin === undefined) {
      return { ok: false, status: 403, error: "Cross-site request not allowed" };
    }
    return { ok: true };
  };

  // Returns true when the request may continue. On rejection it has already
  // written the 403 response. Allowed browser origins get CORS headers.
  const apply = (req, res) => {
    const verdict = check(req);
    if (!verdict.ok) {
      res.writeHead(verdict.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: verdict.error }));
      return false;
    }
    if (req.headers.origin) {
      res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
      res.setHeader("Access-Control-Allow-Methods", methods);
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Vary", "Origin");
    }
    return true;
  };

  return { bindHost, allowedOrigins, check, apply };
};
