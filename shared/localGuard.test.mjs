import test from "node:test";
import assert from "node:assert/strict";
import { createLocalGuard } from "./localGuard.mjs";

const req = (headers) => ({ headers });

test("binds to loopback by default", () => {
  assert.equal(createLocalGuard({}).bindHost, "127.0.0.1");
  assert.equal(createLocalGuard({ BRIDGE_HOST: "0.0.0.0" }).bindHost, "0.0.0.0");
});

test("allows the dashboard origins and origin-less local callers", () => {
  const guard = createLocalGuard({});
  assert.equal(guard.check(req({ host: "localhost:8787", origin: "http://localhost:3000" })).ok, true);
  assert.equal(guard.check(req({ host: "127.0.0.1:8787", origin: "http://127.0.0.1:3000" })).ok, true);
  assert.equal(guard.check(req({ host: "127.0.0.1:8787" })).ok, true);
});

test("rejects foreign origins, including null and simple-request CSRF", () => {
  const guard = createLocalGuard({});
  assert.equal(guard.check(req({ host: "127.0.0.1:8787", origin: "https://evil.example" })).ok, false);
  assert.equal(guard.check(req({ host: "127.0.0.1:8787", origin: "null" })).ok, false);
  assert.equal(guard.check(req({ host: "127.0.0.1:8787", "sec-fetch-site": "cross-site" })).ok, false);
});

test("rejects non-loopback Host headers (DNS rebinding)", () => {
  const guard = createLocalGuard({});
  assert.equal(guard.check(req({ host: "evil.example:8787" })).ok, false);
  assert.equal(guard.check(req({ host: "192.168.1.20:8787" })).ok, false);
  const lan = createLocalGuard({ BRIDGE_ALLOWED_HOSTS: "192.168.1.20" });
  assert.equal(lan.check(req({ host: "192.168.1.20:8787" })).ok, true);
});

test("custom origin list replaces the defaults", () => {
  const guard = createLocalGuard({ BRIDGE_ALLOWED_ORIGINS: "http://localhost:5173/" });
  assert.equal(guard.check(req({ host: "localhost", origin: "http://localhost:5173" })).ok, true);
  assert.equal(guard.check(req({ host: "localhost", origin: "http://localhost:3000" })).ok, false);
});

test("apply writes 403 on rejection and CORS headers on allowed origin", () => {
  const guard = createLocalGuard({});
  const written = {};
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    writeHead(status) { written.status = status; },
    end(body) { written.body = body; },
  };
  assert.equal(guard.apply(req({ host: "localhost", origin: "https://evil.example" }), res), false);
  assert.equal(written.status, 403);
  const okRes = { ...res, headers: {} };
  assert.equal(guard.apply(req({ host: "localhost", origin: "http://localhost:3000" }), okRes), true);
  assert.equal(okRes.headers["Access-Control-Allow-Origin"], "http://localhost:3000");
});
