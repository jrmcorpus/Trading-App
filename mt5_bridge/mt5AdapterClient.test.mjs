import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import {
  createMt5AdapterClient,
  createPersistentAdapter,
  createReadCache,
  readTtlMs,
  runOneShotAdapter,
} from "./mt5AdapterClient.mjs";

const silent = { warn() {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

// Fake `python mt5_adapter.py --serve` child. `onRequest(msg, child)` decides
// whether/how to answer; returns a response object or undefined (no reply).
const makeFakeChild = ({ onRequest, ready = true } = {}) => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.received = [];
  child.kill = () => {
    if (child.killed) return;
    child.killed = true;
    setImmediate(() => child.emit("exit", null, "SIGTERM"));
  };
  child.reply = (id, response) => child.stdout.write(`${JSON.stringify({ id, response })}\n`);
  let buffer = "";
  child.stdin.on("data", (chunk) => {
    buffer += String(chunk);
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      const message = JSON.parse(line);
      child.received.push(message);
      const response = onRequest?.(message, child);
      if (response !== undefined) child.reply(message.id, response);
    }
  });
  if (ready) setImmediate(() => child.stdout.write(`${JSON.stringify({ event: "ready", pid: 1 })}\n`));
  return child;
};

const makeSpawn = (factory) => {
  const children = [];
  const spawnFn = (...args) => {
    const child = factory(children.length, ...args);
    children.push(child);
    return child;
  };
  return { spawnFn, children };
};

test("readTtlMs: suggested lifetimes and zero for execute", () => {
  assert.equal(readTtlMs({ action: "ticks" }), 500);
  assert.equal(readTtlMs({ action: "candles", timeframe: "M1" }), 1000);
  assert.equal(readTtlMs({ action: "candles", timeframe: "H1" }), 5000);
  assert.equal(readTtlMs({ action: "positions" }), 1000);
  assert.equal(readTtlMs({ action: "symbols" }), 60000);
  assert.equal(readTtlMs({ action: "health" }), 5000);
  assert.equal(readTtlMs({ action: "execute" }), 0);
});

test("read cache: serves within TTL, reloads after expiry, keys by params", async () => {
  let clock = 1000;
  const cache = createReadCache({ now: () => clock });
  let loads = 0;
  const loader = async (payload) => ({ ok: true, n: ++loads, symbol: payload.symbol });

  const a = await cache.get({ action: "ticks", symbol: "GOLD" }, loader);
  const b = await cache.get({ symbol: "GOLD", action: "ticks" }, loader); // key order independent
  assert.equal(a.n, 1);
  assert.equal(b.n, 1);
  const other = await cache.get({ action: "ticks", symbol: "ETHUSD" }, loader);
  assert.equal(other.n, 2);

  clock += 501;
  const c = await cache.get({ action: "ticks", symbol: "GOLD" }, loader);
  assert.equal(c.n, 3);
});

test("read cache: de-duplicates concurrent identical reads, does not cache errors", async () => {
  const cache = createReadCache();
  let loads = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const loader = async () => {
    loads += 1;
    await gate;
    return { ok: false, error: "down" };
  };
  const all = Promise.all(Array.from({ length: 12 }, () => cache.get({ action: "positions" }, loader)));
  release();
  const results = await all;
  assert.equal(loads, 1);
  assert.ok(results.every((r) => r.error === "down"));
  await cache.get({ action: "positions" }, loader);
  assert.equal(loads, 2, "error result must not be cached");
});

test("read cache: refuses execute and fresh bypasses the cache", async () => {
  const cache = createReadCache();
  assert.throws(() => cache.get({ action: "execute", request: {} }, async () => ({ ok: true })));
  let loads = 0;
  const loader = async () => ({ ok: true, n: ++loads });
  await cache.get({ action: "account" }, loader);
  const fresh = await cache.get({ action: "account" }, loader, { fresh: true });
  assert.equal(fresh.n, 2);
});

test("read cache: invalidate drops entries and ignores results started before it", async () => {
  const cache = createReadCache();
  let loads = 0;
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const loader = async () => {
    loads += 1;
    if (loads === 1) await slow;
    return { ok: true, n: loads };
  };
  const stale = cache.get({ action: "positions" }, loader);
  cache.invalidate(["positions"]);
  const after = await cache.get({ action: "positions" }, loader); // must not join the stale in-flight read
  assert.equal(after.n, 2);
  release();
  await stale;
  const third = await cache.get({ action: "positions" }, loader);
  assert.equal(third.n, 2, "cached value is the post-invalidate read, not the stale one");
});

test("persistent adapter: matches out-of-order responses by id", async () => {
  const { spawnFn, children } = makeSpawn(() =>
    makeFakeChild({
      onRequest: (msg, child) => {
        // Answer the first request only after the second.
        if (msg.payload.symbol === "A") {
          child.pendingA = msg.id;
          return undefined;
        }
        child.reply(msg.id, { ok: true, symbol: "B" });
        child.reply(child.pendingA, { ok: true, symbol: "A" });
        return undefined;
      },
    })
  );
  const adapter = createPersistentAdapter({ pythonBin: "py", scriptPath: "x", spawnFn, logger: silent });
  const [a, b] = await Promise.all([
    adapter.request({ action: "ticks", symbol: "A" }),
    adapter.request({ action: "ticks", symbol: "B" }),
  ]);
  assert.equal(a.response.symbol, "A");
  assert.equal(b.response.symbol, "B");
  assert.equal(children.length, 1, "one long-lived child for many calls");
  assert.deepEqual(children[0].received.map((m) => m.payload.symbol), ["A", "B"]);
  adapter.close();
});

test("persistent adapter: timeout kills a stuck child and respawns", async () => {
  const { spawnFn, children } = makeSpawn((index) =>
    makeFakeChild({ onRequest: index === 0 ? () => undefined : () => ({ ok: true, from: index }) })
  );
  const adapter = createPersistentAdapter({
    pythonBin: "py",
    scriptPath: "x",
    spawnFn,
    logger: silent,
    respawnDelayMs: 5,
  });
  const first = await adapter.request({ action: "health" }, { timeoutMs: 30 });
  assert.equal(first.sent, true);
  assert.equal(first.timedOut, true);
  assert.equal(children[0].killed, true);
  const second = await adapter.request({ action: "health" }, { timeoutMs: 500 });
  assert.equal(second.response.from, 1);
  assert.equal(children.length, 2);
  adapter.close();
});

test("persistent adapter: crash fails in-flight calls and auto-respawns", async () => {
  const { spawnFn, children } = makeSpawn((index) =>
    makeFakeChild({
      onRequest: (msg, child) => {
        if (index === 0) {
          setImmediate(() => child.emit("exit", 1, null));
          return undefined;
        }
        return { ok: true, from: index };
      },
    })
  );
  const adapter = createPersistentAdapter({
    pythonBin: "py",
    scriptPath: "x",
    spawnFn,
    logger: silent,
    respawnDelayMs: 5,
  });
  const crashed = await adapter.request({ action: "positions" });
  assert.equal(crashed.sent, true);
  assert.equal(crashed.crashed, true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(children.length, 2, "respawned without a new request");
  assert.equal(adapter.isReady(), true);
  const ok = await adapter.request({ action: "positions" });
  assert.equal(ok.response.from, 1);
  adapter.close();
});

test("persistent adapter: busy-but-alive child is not killed on a queued timeout", async () => {
  const { spawnFn, children } = makeSpawn(() =>
    makeFakeChild({
      onRequest: (msg, child) => {
        if (msg.payload.n === 1) child.firstId = msg.id;
        // Answer n=1 only once n=2 is queued, i.e. the child is busy but alive.
        if (msg.payload.n === 2) setTimeout(() => child.reply(child.firstId, { ok: true }), 40);
        return undefined; // n === 2 never answered
      },
    })
  );
  const adapter = createPersistentAdapter({ pythonBin: "py", scriptPath: "x", spawnFn, logger: silent });
  await adapter.ensureReady();
  const first = adapter.request({ action: "ticks", n: 1 }, { timeoutMs: 5000 });
  await tick();
  const second = await adapter.request({ action: "ticks", n: 2 }, { timeoutMs: 120 });
  assert.equal(second.timedOut, true);
  assert.equal((await first).response.ok, true);
  assert.equal(children[0].killed, false);
  adapter.close();
});

test("persistent adapter: a read timeout never kills a child with an order in flight", async () => {
  // Child is silent (order_send blocking); a queued read times out meanwhile.
  const { spawnFn, children } = makeSpawn(() => makeFakeChild({ onRequest: () => undefined }));
  const adapter = createPersistentAdapter({ pythonBin: "py", scriptPath: "x", spawnFn, logger: silent });
  await adapter.ensureReady();
  const order = adapter.request({ action: "execute", side: "BUY" }, { timeoutMs: 400 });
  await tick();
  const read = await adapter.request({ action: "positions" }, { timeoutMs: 60 });
  assert.equal(read.timedOut, true);
  assert.equal(children[0].killed, false, "read timeout must not kill while an order is pending");
  const orderResult = await order;
  assert.equal(orderResult.timedOut, true);
  assert.equal(children[0].killed, true, "order's own timeout still kills a stuck child");
  adapter.close();
});

test("one-shot adapter: timeout kills the process", async () => {
  let killed = false;
  const spawnFn = () => {
    const child = makeFakeChild({ ready: false });
    const kill = child.kill;
    child.kill = () => {
      killed = true;
      kill();
    };
    return child;
  };
  const result = await runOneShotAdapter({ pythonBin: "py", scriptPath: "x", payload: { action: "health" }, timeoutMs: 30, spawnFn });
  assert.equal(result.ok, false);
  assert.equal(result.status, "TIMEOUT");
  assert.equal(killed, true);
});

test("client: execute is never cached, de-duplicated or retried", async () => {
  const requests = [];
  const persistentAdapter = {
    request: async (payload) => {
      requests.push(payload);
      return { sent: true, response: { ok: true, ticket: requests.length } };
    },
    close() {},
  };
  const client = createMt5AdapterClient({ persistentAdapter, oneShot: async () => assert.fail("no one-shot") });
  const order = { action: "PLACE", symbol: "EURUSD", side: "BUY", lots: 0.01, sl: 1, tp: 2 };
  const [a, b] = await Promise.all([client.call({ action: "execute", request: order }), client.call({ action: "execute", request: order })]);
  assert.equal(requests.length, 2, "two identical orders are two sends, never joined");
  assert.notEqual(a.ticket, b.ticket);
  assert.equal(client.cache.size(), 0);
});

test("client: execute timeout after send returns UNKNOWN and does not resend", async () => {
  let sends = 0;
  let oneShots = 0;
  const persistentAdapter = {
    request: async () => {
      sends += 1;
      return { sent: true, timedOut: true, error: "timed out" };
    },
    close() {},
  };
  const client = createMt5AdapterClient({
    persistentAdapter,
    oneShot: async () => {
      oneShots += 1;
      return { ok: true };
    },
    spawnFn: () => assert.fail("execute must not fall back after a send"),
  });
  const result = await client.call({ action: "execute", request: { action: "CLOSE", ticket: 1 } });
  assert.equal(result.ok, false);
  assert.equal(result.status, "UNKNOWN");
  assert.equal(sends, 1);
  assert.equal(oneShots, 0);
});

test("client: execute falls back to exactly one one-shot only when never sent", async () => {
  let spawns = 0;
  const spawnFn = () => {
    spawns += 1;
    const child = makeFakeChild({ ready: false });
    child.stdin.on("finish", () => {
      child.stdout.end(JSON.stringify({ ok: true, ticket: 9 }));
      setImmediate(() => child.emit("close", 0));
    });
    return child;
  };
  const persistentAdapter = { request: async () => ({ sent: false, error: "unavailable" }), close() {} };
  const client = createMt5AdapterClient({ persistentAdapter, spawnFn });
  const result = await client.call({ action: "execute", request: { action: "CLOSE", ticket: 1 } });
  assert.equal(result.ticket, 9);
  assert.equal(spawns, 1);
});

test("client: execute invalidates cached positions", async () => {
  let positionsLoads = 0;
  const persistentAdapter = {
    request: async (payload) => {
      if (payload.action === "positions") return { sent: true, response: { ok: true, n: ++positionsLoads } };
      return { sent: true, response: { ok: true } };
    },
    close() {},
  };
  const client = createMt5AdapterClient({ persistentAdapter });
  await client.call({ action: "positions" });
  await client.call({ action: "positions" });
  assert.equal(positionsLoads, 1);
  await client.call({ action: "execute", request: { action: "CLOSE", ticket: 1 } });
  const after = await client.call({ action: "positions" });
  assert.equal(after.n, 2);
});

test("client: read falls back to one-shot when persistent is unavailable, not on timeout", async () => {
  let oneShots = 0;
  let mode = "unavailable";
  const persistentAdapter = {
    request: async () => (mode === "unavailable" ? { sent: false, error: "x" } : { sent: true, timedOut: true, error: "t" }),
    close() {},
  };
  const client = createMt5AdapterClient({
    persistentAdapter,
    oneShot: async () => {
      oneShots += 1;
      return { ok: true, via: "one-shot" };
    },
  });
  const viaOneShot = await client.call({ action: "symbols", symbol: "" });
  assert.equal(viaOneShot.via, "one-shot");
  mode = "timeout";
  const timedOut = await client.call({ action: "ticks", symbol: "GOLD" });
  assert.equal(timedOut.status, "TIMEOUT");
  assert.equal(oneShots, 1);
  await tick();
});
