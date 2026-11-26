// MT5 adapter transport for the native bridge.
//
// - createPersistentAdapter: one long-lived `python mt5_adapter.py --serve`
//   child, JSON lines matched by id, per-call timeout, auto-respawn.
// - runOneShotAdapter: the original spawn-per-request path, now with a
//   timeout and kill. Used only when the persistent child is unavailable.
// - createReadCache: short TTL cache + in-flight de-duplication for READ
//   actions only. Order actions (execute) are never cached, joined or retried.
// - createMt5AdapterClient: ties the three together.

import { spawn as nodeSpawn } from "node:child_process";

export const READ_ACTIONS = new Set(["health", "candles", "account", "positions", "history", "ticks", "market", "symbols"]);

// Actions whose results change when an order is placed, modified or closed.
export const ORDER_SENSITIVE_ACTIONS = ["positions", "account", "history"];

const CANDLE_TTL_BY_TF = { M1: 1000, M5: 2000 };

export const readTtlMs = (payload = {}) => {
  const action = String(payload.action || "").toLowerCase();
  switch (action) {
    case "ticks":
      return 500;
    case "candles":
      return CANDLE_TTL_BY_TF[String(payload.timeframe || "").toUpperCase()] ?? 5000;
    case "market":
      // Carries a live tick as well as candles.
      return 1000;
    case "positions":
      return 1000;
    case "account":
      return 1500;
    case "history":
      return 5000;
    case "symbols":
      return 60000;
    case "health":
      return 5000;
    default:
      return 0;
  }
};

export const isReadAction = (payload) => READ_ACTIONS.has(String(payload?.action || "").toLowerCase());

const stableStringify = (value) => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
};

export const readCacheKey = (payload) => stableStringify(payload);

export const createReadCache = ({ now = () => Date.now(), ttlFor = readTtlMs } = {}) => {
  const entries = new Map(); // key -> { value, expiresAt }
  const inFlight = new Map(); // key -> { promise, generation }
  const generations = new Map(); // action -> number, bumped on invalidate

  const generationOf = (action) => generations.get(action) || 0;

  const get = (payload, loader, { fresh = false } = {}) => {
    if (!isReadAction(payload)) {
      throw new Error(`read cache refused non-read action: ${payload?.action}`);
    }
    const action = String(payload.action).toLowerCase();
    const key = readCacheKey(payload);
    const ttl = ttlFor(payload);
    const generation = generationOf(action);

    if (!fresh) {
      const hit = entries.get(key);
      if (hit && hit.expiresAt > now()) return Promise.resolve(hit.value);
      const pending = inFlight.get(key);
      if (pending && pending.generation === generation) return pending.promise;
    }

    const promise = Promise.resolve()
      .then(() => loader(payload))
      .then((value) => {
        // Do not store a result that started before an invalidation.
        if (ttl > 0 && value && value.ok === true && generationOf(action) === generation) {
          entries.set(key, { value, expiresAt: now() + ttl });
        }
        return value;
      })
      .finally(() => {
        const current = inFlight.get(key);
        if (current && current.promise === promise) inFlight.delete(key);
      });
    inFlight.set(key, { promise, generation });
    return promise;
  };

  const actionOfKey = (key) => {
    try {
      return String(JSON.parse(key).action).toLowerCase();
    } catch {
      return "";
    }
  };

  // Drop cached and in-flight reads so the next caller sees post-order state.
  const invalidate = (actions) => {
    const set = new Set(actions.map((action) => String(action).toLowerCase()));
    for (const action of set) generations.set(action, generationOf(action) + 1);
    for (const key of Array.from(entries.keys())) {
      if (set.has(actionOfKey(key))) entries.delete(key);
    }
    for (const key of Array.from(inFlight.keys())) {
      if (set.has(actionOfKey(key))) inFlight.delete(key);
    }
  };

  return { get, invalidate, size: () => entries.size, inFlightSize: () => inFlight.size };
};

export const runOneShotAdapter = ({
  pythonBin,
  scriptPath,
  payload,
  timeoutMs = 15000,
  spawnFn = nodeSpawn,
  env = process.env,
}) =>
  new Promise((resolve) => {
    let settled = false;
    let child;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try {
        child?.kill();
      } catch {
        // already gone
      }
      finish({ ok: false, status: "TIMEOUT", error: `MT5 adapter timed out after ${timeoutMs} ms` });
    }, timeoutMs);

    try {
      child = spawnFn(pythonBin, [scriptPath], { stdio: ["pipe", "pipe", "pipe"], env, windowsHide: true });
    } catch (err) {
      finish({ ok: false, error: `MT5 adapter process failed: ${err instanceof Error ? err.message : String(err)}` });
      return;
    }
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (err) => {
      finish({ ok: false, error: `MT5 adapter process failed: ${err.message}` });
    });
    child.on("close", () => {
      try {
        const parsed = JSON.parse(stdout || "{}");
        if (parsed && typeof parsed === "object") {
          finish(parsed);
          return;
        }
      } catch {
        // sanitized error below
      }
      finish({ ok: false, error: stderr.trim() || "MT5 adapter returned invalid JSON" });
    });
    child.stdin.on("error", () => {
      // child exited before reading stdin; close handler reports it
    });
    child.stdin.end(JSON.stringify(payload));
  });

// Result of persistent.request():
//   { sent: true,  response }                        -> child answered
//   { sent: true,  error, timedOut?, crashed? }      -> written, outcome unknown
//   { sent: false, error }                           -> never written; safe to send elsewhere
export const createPersistentAdapter = ({
  pythonBin,
  scriptPath,
  env = process.env,
  spawnFn = nodeSpawn,
  startupTimeoutMs = 20000,
  respawnDelayMs = 1000,
  maxRespawnDelayMs = 30000,
  logger = console,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = () => Date.now(),
} = {}) => {
  let child = null;
  let ready = false;
  let starting = null;
  let generation = 0;
  let nextId = 1;
  let lastActivityAt = 0;
  let consecutiveFailures = 0;
  let respawnTimer = null;
  let closed = false;
  const pending = new Map(); // id -> { resolve, timer, child }
  const stats = { spawns: 0, crashes: 0, timeouts: 0, kills: 0 };

  const failPending = (forChild, reason) => {
    for (const [id, entry] of Array.from(pending.entries())) {
      if (entry.child !== forChild) continue;
      pending.delete(id);
      clearTimer(entry.timer);
      entry.resolve({ sent: true, crashed: true, error: reason });
    }
  };

  const scheduleRespawn = () => {
    if (closed || respawnTimer) return;
    const delay = Math.min(maxRespawnDelayMs, respawnDelayMs * 2 ** Math.max(0, consecutiveFailures - 1));
    respawnTimer = setTimer(() => {
      respawnTimer = null;
      if (!closed && !child) void ensureReady();
    }, delay);
    respawnTimer?.unref?.();
  };

  const handleExit = (forChild, reason) => {
    if (child !== forChild) return;
    child = null;
    ready = false;
    stats.crashes += 1;
    consecutiveFailures += 1;
    failPending(forChild, reason);
    logger?.warn?.(`[mt5-adapter] persistent adapter stopped: ${reason}`);
    scheduleRespawn();
  };

  const kill = (reason) => {
    const target = child;
    if (!target) return;
    stats.kills += 1;
    handleExit(target, reason);
    try {
      target.kill();
    } catch {
      // already gone
    }
  };

  const start = () =>
    new Promise((resolve) => {
      generation += 1;
      const myGeneration = generation;
      let proc;
      try {
        proc = spawnFn(pythonBin, [scriptPath, "--serve"], {
          stdio: ["pipe", "pipe", "pipe"],
          env,
          windowsHide: true,
        });
      } catch (err) {
        consecutiveFailures += 1;
        scheduleRespawn();
        resolve(false);
        return;
      }
      stats.spawns += 1;
      child = proc;
      ready = false;
      let buffer = "";
      let stderrTail = "";
      let resolved = false;
      const settle = (value) => {
        if (resolved) return;
        resolved = true;
        clearTimer(startupTimer);
        resolve(value);
      };
      const startupTimer = setTimer(() => {
        if (child === proc && !ready) {
          kill(`startup exceeded ${startupTimeoutMs} ms`);
        }
        settle(false);
      }, startupTimeoutMs);

      proc.stdout.on("data", (chunk) => {
        buffer += String(chunk);
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
          if (!line) continue;
          let message;
          try {
            message = JSON.parse(line);
          } catch {
            continue; // stray output, not protocol
          }
          if (!message || typeof message !== "object") continue;
          lastActivityAt = now();
          if (message.event === "ready") {
            if (child === proc && myGeneration === generation) {
              ready = true;
              consecutiveFailures = 0;
            }
            settle(true);
            continue;
          }
          if (message.event === "fatal") {
            logger?.warn?.(`[mt5-adapter] persistent adapter fatal: ${message.error || "unknown"}`);
            continue;
          }
          const entry = pending.get(message.id);
          if (!entry || entry.child !== proc) continue;
          pending.delete(message.id);
          clearTimer(entry.timer);
          const response =
            message.response && typeof message.response === "object"
              ? message.response
              : { ok: false, error: "MT5 adapter returned an invalid response" };
          entry.resolve({ sent: true, response });
        }
      });
      proc.stderr.on("data", (chunk) => {
        stderrTail = (stderrTail + String(chunk)).slice(-2000);
      });
      proc.stdin.on("error", () => {
        // exit handler reports it
      });
      proc.on("error", (err) => {
        handleExit(proc, `process error: ${err.message}`);
        settle(false);
      });
      proc.on("exit", (code, signal) => {
        const tail = stderrTail.trim().split(/\r?\n/).slice(-1)[0] || "";
        handleExit(proc, `exited (code=${code ?? "null"} signal=${signal ?? "null"})${tail ? `: ${tail}` : ""}`);
        settle(false);
      });
    });

  const ensureReady = async () => {
    if (closed) return false;
    if (child && ready) return true;
    if (!starting) {
      if (respawnTimer) {
        clearTimer(respawnTimer);
        respawnTimer = null;
      }
      starting = start().finally(() => {
        starting = null;
      });
    }
    return starting;
  };

  const request = async (payload, { timeoutMs = 8000, waitForReady = true } = {}) => {
    if (!(child && ready)) {
      if (!waitForReady) return { sent: false, error: "MT5 persistent adapter not ready" };
      const ok = await ensureReady();
      if (!ok || !child || !ready) return { sent: false, error: "MT5 persistent adapter unavailable" };
    }
    const proc = child;
    const id = `${generation}-${nextId++}`;
    return new Promise((resolve) => {
      const timer = setTimer(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        stats.timeouts += 1;
        resolve({ sent: true, timedOut: true, error: `MT5 adapter timed out after ${timeoutMs} ms` });
        // Kill only a stuck child (no output for a full timeout), not one that is
        // merely working through a queue. Never let a read timeout kill a child
        // that has an order in flight; the order's own (longer) timeout handles that.
        const orderInFlight = [...pending.values()].some((e) => e.isOrder && e.child === proc);
        if (child === proc && !orderInFlight && now() - lastActivityAt >= timeoutMs) {
          kill(`no response for ${timeoutMs} ms`);
        }
      }, timeoutMs);
      const isOrder = payload?.action === "execute";
      pending.set(id, { resolve, timer, child: proc, isOrder });
      if (pending.size === 1 || isOrder) lastActivityAt = Math.max(lastActivityAt, now());
      try {
        proc.stdin.write(`${JSON.stringify({ id, payload })}\n`);
      } catch (err) {
        pending.delete(id);
        clearTimer(timer);
        resolve({ sent: false, error: `MT5 adapter write failed: ${err instanceof Error ? err.message : String(err)}` });
      }
    });
  };

  const close = () => {
    closed = true;
    if (respawnTimer) clearTimer(respawnTimer);
    const target = child;
    if (target) {
      handleExit(target, "closed");
      try {
        target.kill();
      } catch {
        // ignore
      }
    }
  };

  return {
    request,
    ensureReady,
    close,
    isReady: () => Boolean(child && ready),
    pendingCount: () => pending.size,
    stats: () => ({ ...stats, ready: Boolean(child && ready), pending: pending.size }),
  };
};

export const createMt5AdapterClient = ({
  pythonBin,
  scriptPath,
  env = process.env,
  callTimeoutMs = 8000,
  executeTimeoutMs = 20000,
  oneShotTimeoutMs = 15000,
  persistent = true,
  spawnFn = nodeSpawn,
  logger = console,
  persistentAdapter,
  oneShot,
  cache = createReadCache(),
} = {}) => {
  const adapter =
    persistentAdapter ||
    (persistent
      ? createPersistentAdapter({
          pythonBin,
          scriptPath,
          spawnFn,
          logger,
          env: { ...env, MT5_SERVE_INIT_TIMEOUT_MS: String(Math.max(1000, callTimeoutMs - 2000)) },
        })
      : null);
  const runOneShot =
    oneShot || ((payload) => runOneShotAdapter({ pythonBin, scriptPath, payload, timeoutMs: oneShotTimeoutMs, spawnFn, env }));

  const loadRead = async (payload) => {
    if (adapter) {
      const result = await adapter.request(payload, { timeoutMs: callTimeoutMs });
      if (result.response) return result.response;
      if (result.timedOut) return { ok: false, status: "TIMEOUT", error: result.error };
      // Not sent, or child died mid-read: a read is safe to repeat once via one-shot.
    }
    return runOneShot(payload);
  };

  const read = (payload, { fresh = false } = {}) => cache.get(payload, loadRead, { fresh });

  // Orders: no cache, no de-duplication, no retry. Exactly one send attempt.
  const execute = async (request) => {
    const payload = { action: "execute", request };
    cache.invalidate(ORDER_SENSITIVE_ACTIONS);
    try {
      if (adapter) {
        const result = await adapter.request(payload, { timeoutMs: executeTimeoutMs });
        if (result.response) return result.response;
        if (result.sent) {
          // Written to the adapter; MT5 may or may not have the order. Never resend.
          return {
            ok: false,
            status: "UNKNOWN",
            message: `MT5 execution result unknown (${result.error}). Check positions/orders before retrying.`,
          };
        }
        // Never reached the adapter: a single one-shot attempt is the only send.
      }
      return await runOneShotAdapter({
        pythonBin,
        scriptPath,
        payload,
        timeoutMs: Math.max(oneShotTimeoutMs, executeTimeoutMs),
        spawnFn,
        env,
      }).then((response) =>
        response?.status === "TIMEOUT"
          ? {
              ok: false,
              status: "UNKNOWN",
              message: `MT5 execution result unknown (${response.error}). Check positions/orders before retrying.`,
            }
          : response
      );
    } finally {
      cache.invalidate(ORDER_SENSITIVE_ACTIONS);
    }
  };

  const call = (payload, options) => {
    const action = String(payload?.action || "").toLowerCase();
    if (action === "execute") return execute(payload.request);
    if (isReadAction(payload)) return read(payload, options);
    // Unknown action: pass straight through without caching.
    return adapter
      ? adapter.request(payload, { timeoutMs: callTimeoutMs }).then((r) => r.response || { ok: false, error: r.error })
      : runOneShot(payload);
  };

  return {
    call,
    read,
    execute,
    warm: () => adapter?.ensureReady(),
    close: () => adapter?.close(),
    stats: () => adapter?.stats() ?? null,
    cache,
  };
};
