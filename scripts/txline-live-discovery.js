#!/usr/bin/env node
/**
 * Live TxLINE diagnostics for PITCH.
 *
 * This script intentionally uses the project server-side credential shape:
 *   - fresh guest JWT from /auth/guest/start
 *   - long-lived TXLINE_CACHED_API_TOKEN from app/.env.local
 *
 * It saves sanitized endpoint evidence. It never writes private keys, JWTs, or
 * API tokens into the result file.
 */

const fs = require("fs");
const path = require("path");

const ENV_PATH = path.resolve(__dirname, "../app/.env.local");
const DEFAULT_OUT = path.resolve(__dirname, "../txline-api-discovery-live.json");
const STREAM_HANDSHAKE_CAPTURE_MS = Number(process.env.TXLINE_DISCOVERY_STREAM_HANDSHAKE_MS || 120000);
const STREAM_READ_CAPTURE_MS = Number(process.env.TXLINE_DISCOVERY_STREAM_READ_MS || 60000);
const STREAM_MAX_EVENTS = Number(process.env.TXLINE_DISCOVERY_STREAM_MAX_EVENTS || 12);
const MAX_INLINE_TEXT = Number(process.env.TXLINE_DISCOVERY_MAX_INLINE_TEXT || 2000000);

function readEnvFile() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`Cannot find ${ENV_PATH}`);
  }
  const env = {};
  for (const line of fs.readFileSync(ENV_PATH, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

function envOptional(env, key) {
  return process.env[key] || env[key] || "";
}

function envRequired(env, key) {
  const value = envOptional(env, key);
  if (!value) throw new Error(`${key} is not set in shell or app/.env.local`);
  return value;
}

function parseArgs() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  return {
    outputFile: outIdx >= 0 && args[outIdx + 1] ? path.resolve(process.cwd(), args[outIdx + 1]) : DEFAULT_OUT,
    streamsOnly: args.includes("--streams-only"),
  };
}

function tokenMeta(value) {
  if (!value) return { present: false };
  return {
    present: true,
    length: value.length,
    prefix: `${value.slice(0, 8)}...`,
    redacted: true,
  };
}

function redactDeep(value) {
  if (Array.isArray(value)) return value.map(redactDeep);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (/token|jwt|authorization|signature|walletSignature|private/i.test(key)) {
      out[key] = tokenMeta(String(child || ""));
    } else {
      out[key] = redactDeep(child);
    }
  }
  return out;
}

function truncateText(text) {
  if (text.length <= MAX_INLINE_TEXT) return { text, truncated: false, bytes: Buffer.byteLength(text) };
  return {
    text: text.slice(0, MAX_INLINE_TEXT),
    truncated: true,
    bytes: Buffer.byteLength(text),
    retainedBytes: Buffer.byteLength(text.slice(0, MAX_INLINE_TEXT)),
  };
}

function normalizeBody(text, contentType) {
  if (!text) return null;
  if (contentType.includes("application/json") || /^[\[{]/.test(text.trim())) {
    try {
      return redactDeep(JSON.parse(text));
    } catch {
      return truncateText(text);
    }
  }
  return truncateText(text);
}

function msSinceEpochDay(epochDay, hour = 0) {
  return (Number(epochDay) * 86400 + Number(hour) * 3600) * 1000;
}

function currentEpochDayHour() {
  const now = Date.now();
  return {
    epochDay: Math.floor(now / 86400000),
    hourOfDay: new Date(now).getUTCHours(),
  };
}

function fixtureEpochDayHour(fixture) {
  const start = Number(fixture?.StartTime || fixture?.startTime || 0);
  if (!start) return currentEpochDayHour();
  return {
    epochDay: Math.floor(start / 86400000),
    hourOfDay: new Date(start).getUTCHours(),
  };
}

function buildUrl(origin, pathName, query) {
  const url = new URL(pathName, origin);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

async function requestRecord(origin, headers, method, pathName, query, body) {
  const url = buildUrl(origin, pathName, query);
  const started = Date.now();
  const record = {
    method,
    path: pathName,
    query: query || {},
    url: `${url.origin}${url.pathname}${url.search}`,
    startedAt: new Date(started).toISOString(),
  };
  try {
    const res = await fetch(url, {
      method,
      headers: {
        ...headers,
        Accept: headers.Accept || "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const contentType = res.headers.get("content-type") || "";
    const text = await res.text();
    return {
      ...record,
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      elapsedMs: Date.now() - started,
      contentType,
      responseHeaders: Object.fromEntries(res.headers.entries()),
      body: normalizeBody(text, contentType),
    };
  } catch (error) {
    return {
      ...record,
      ok: false,
      status: "FETCH_ERROR",
      elapsedMs: Date.now() - started,
      error: {
        name: error?.name,
        message: error?.message,
        cause: error?.cause ? { name: error.cause.name, message: error.cause.message, code: error.cause.code } : undefined,
      },
    };
  }
}

async function startGuestSession(origin) {
  const started = Date.now();
  const url = buildUrl(origin, "/auth/guest/start");
  try {
    const res = await fetch(url, { method: "POST", headers: { Accept: "application/json" } });
    const contentType = res.headers.get("content-type") || "";
    const text = await res.text();
    let raw = null;
    try {
      raw = JSON.parse(text);
    } catch {
      raw = null;
    }
    return {
      jwt: raw?.token || null,
      record: {
        method: "POST",
        path: "/auth/guest/start",
        query: {},
        url: `${url.origin}${url.pathname}`,
        startedAt: new Date(started).toISOString(),
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        elapsedMs: Date.now() - started,
        contentType,
        responseHeaders: Object.fromEntries(res.headers.entries()),
        body: raw ? redactDeep(raw) : normalizeBody(text, contentType),
      },
    };
  } catch (error) {
    return {
      jwt: null,
      record: {
        method: "POST",
        path: "/auth/guest/start",
        query: {},
        url: `${url.origin}${url.pathname}`,
        startedAt: new Date(started).toISOString(),
        ok: false,
        status: "FETCH_ERROR",
        elapsedMs: Date.now() - started,
        error: {
          name: error?.name,
          message: error?.message,
          cause: error?.cause ? { name: error.cause.name, message: error.cause.message, code: error.cause.code } : undefined,
        },
      },
    };
  }
}

async function streamRecord(origin, headers, pathName) {
  const url = buildUrl(origin, pathName);
  const started = Date.now();
  const controller = new AbortController();
  const handshakeTimer = setTimeout(() => controller.abort("stream handshake capture window elapsed"), STREAM_HANDSHAKE_CAPTURE_MS);
  const record = {
    method: "GET",
    path: pathName,
    url: `${url.origin}${url.pathname}`,
    startedAt: new Date(started).toISOString(),
    capture: {
      handshakeMs: STREAM_HANDSHAKE_CAPTURE_MS,
      readMs: STREAM_READ_CAPTURE_MS,
      maxEvents: STREAM_MAX_EVENTS,
    },
  };

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { ...headers, Accept: "text/event-stream" },
      signal: controller.signal,
    });
    clearTimeout(handshakeTimer);
    const contentType = res.headers.get("content-type") || "";
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    const chunks = [];
    let bytes = 0;
    let events = 0;
    let doneNaturally = false;
    let readEndedReason = null;
    const readController = new AbortController();
    const readTimer = setTimeout(() => readController.abort("stream read capture window elapsed"), STREAM_READ_CAPTURE_MS);

    while (reader) {
      if (readController.signal.aborted || events >= STREAM_MAX_EVENTS) break;
      let race;
      try {
        race = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            readController.signal.addEventListener("abort", () => reject(new Error(String(readController.signal.reason))), { once: true });
          }),
        ]);
      } catch (error) {
        readEndedReason = error?.message || "stream read interrupted";
        break;
      }
      if (race.done) {
        doneNaturally = true;
        readEndedReason = "remote stream closed";
        break;
      }
      const text = decoder.decode(race.value, { stream: true });
      chunks.push(text);
      bytes += Buffer.byteLength(text);
      events += text.split("\n\n").filter(Boolean).length;
    }
    clearTimeout(readTimer);
    if (!readEndedReason && events >= STREAM_MAX_EVENTS) readEndedReason = "max event capture reached";
    if (!readEndedReason && readController.signal.aborted) readEndedReason = String(readController.signal.reason);
    try {
      await reader?.cancel();
    } catch {}

    const capturedText = chunks.join("");
    return {
      ...record,
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      elapsedMs: Date.now() - started,
      contentType,
      responseHeaders: Object.fromEntries(res.headers.entries()),
      doneNaturally,
      readEndedReason,
      eventsObserved: events,
      bytesObserved: bytes,
      body: truncateText(capturedText),
    };
  } catch (error) {
    clearTimeout(handshakeTimer);
    return {
      ...record,
      ok: false,
      status: "STREAM_ERROR",
      elapsedMs: Date.now() - started,
      error: {
        name: error?.name,
        message: error?.message,
        cause: error?.cause ? { name: error.cause.name, message: error.cause.message, code: error.cause.code } : undefined,
      },
    };
  }
}

function asArray(body) {
  if (Array.isArray(body)) return body;
  if (body?.data && Array.isArray(body.data)) return body.data;
  if (body?.text) {
    try {
      const parsed = JSON.parse(body.text);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function pickFixtures(snapshotRecords) {
  const all = [];
  for (const record of snapshotRecords) all.push(...asArray(record.body));
  const byId = new Map();
  for (const fixture of all) {
    const id = Number(fixture?.FixtureId || fixture?.fixtureId);
    if (id) byId.set(id, fixture);
  }
  const fixtures = [...byId.values()].sort((a, b) => Number(a.StartTime || 0) - Number(b.StartTime || 0));
  const now = Date.now();
  const past = fixtures.filter((fixture) => Number(fixture.StartTime || 0) < now).slice(-3);
  const future = fixtures.filter((fixture) => Number(fixture.StartTime || 0) >= now).slice(0, 3);
  const known = [
    { FixtureId: 18192996, StartTime: 0, Competition: "known-proof-control" },
    { FixtureId: 18257865, StartTime: 1784408400000, Competition: "current-app-observed" },
  ];
  return [...past, ...future, ...known].filter((fixture, idx, arr) => {
    const id = Number(fixture.FixtureId || fixture.fixtureId);
    return id && arr.findIndex((item) => Number(item.FixtureId || item.fixtureId) === id) === idx;
  });
}

function findScoreSeq(scoreBody) {
  const events = asArray(scoreBody);
  const withSeq = events
    .map((event) => Number(event?.Seq ?? event?.seq))
    .filter((seq) => Number.isFinite(seq))
    .sort((a, b) => b - a);
  return withSeq[0] || null;
}

function findOddsMessage(oddsBody) {
  const rows = asArray(oddsBody);
  for (const row of rows) {
    const messageId = row?.MessageId || row?.messageId || row?.Id || row?.id;
    const ts = row?.Ts || row?.ts || row?.Timestamp || row?.timestamp;
    if (messageId && ts) return { messageId, ts };
  }
  return null;
}

async function main() {
  const args = parseArgs();
  const env = readEnvFile();
  const origin = envRequired(env, "TXLINE_API_ORIGIN");
  const configuredCompetitionIds = envOptional(env, "TXLINE_COMPETITION_IDS")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const competitionIds = [...new Set([...configuredCompetitionIds, "72", "430"])];
  const apiToken = envOptional(env, "TXLINE_CACHED_API_TOKEN");
  const activeTxSig = envOptional(env, "TXLINE_ACTIVE_TX_SIG");

  const output = {
    generatedAt: new Date().toISOString(),
    origin,
    notes: [
      "Normal JSON/API requests are made without an HTTP request timeout.",
      "SSE endpoints use a finite capture window so this diagnostic can finish and write evidence.",
      "Private key, guest JWT, API token, and wallet signatures are redacted.",
    ],
    auth: {
      activeTxSig: tokenMeta(activeTxSig),
      cachedApiToken: tokenMeta(apiToken),
      guestJwt: null,
      mode: apiToken ? "guest-jwt-plus-cached-api-token" : "guest-jwt-only",
    },
    config: {
      streamHandshakeCaptureMs: STREAM_HANDSHAKE_CAPTURE_MS,
      streamReadCaptureMs: STREAM_READ_CAPTURE_MS,
      streamMaxEvents: STREAM_MAX_EVENTS,
      competitionIds,
    },
    endpoints: {},
    selectedFixtures: [],
    conclusions: [],
  };

  console.log(`TxLINE live discovery → ${origin}`);
  console.log(`Output → ${args.outputFile}`);
  console.log("Starting guest JWT...");

  const guest = await startGuestSession(origin);
  output.endpoints["POST /auth/guest/start"] = guest.record;
  const actualJwt = guest.jwt;
  output.auth.guestJwt = tokenMeta(actualJwt);
  if (!actualJwt) throw new Error("Could not obtain guest JWT for TxLINE diagnostics.");

  const headers = {
    Authorization: `Bearer ${actualJwt}`,
    Accept: "application/json",
  };
  if (apiToken) headers["X-Api-Token"] = apiToken;

  if (args.streamsOnly) {
    console.log("Testing global streams only...");
    output.endpoints["GET /api/scores/stream"] = await streamRecord(origin, headers, "/api/scores/stream");
    output.endpoints["GET /api/odds/stream"] = await streamRecord(origin, headers, "/api/odds/stream");
    const endpointValues = Object.values(output.endpoints);
    output.summary = {
      totalEndpoints: endpointValues.length,
      ok: endpointValues.filter((entry) => entry.ok).length,
      failed: endpointValues.filter((entry) => !entry.ok).length,
      streams: ["/api/scores/stream", "/api/odds/stream"].map((pathName) => {
        const entry = output.endpoints[`GET ${pathName}`];
        return {
          path: pathName,
          ok: entry?.ok,
          status: entry?.status,
          elapsedMs: entry?.elapsedMs,
          contentType: entry?.contentType,
          readEndedReason: entry?.readEndedReason,
          eventsObserved: entry?.eventsObserved || 0,
          bytesObserved: entry?.bytesObserved || 0,
          error: entry?.error || null,
        };
      }),
    };
    fs.writeFileSync(args.outputFile, JSON.stringify(output, null, 2));
    console.log(`Saved stream endpoint records to ${args.outputFile}`);
    console.log(JSON.stringify(output.summary, null, 2));
    return;
  }

  const snapshotRecords = [];
  snapshotRecords.push(await requestRecord(origin, headers, "GET", "/api/fixtures/snapshot"));
  output.endpoints["GET /api/fixtures/snapshot"] = snapshotRecords[0];
  for (const competitionId of competitionIds) {
    const record = await requestRecord(origin, headers, "GET", "/api/fixtures/snapshot", { competitionId });
    snapshotRecords.push(record);
    output.endpoints[`GET /api/fixtures/snapshot?competitionId=${competitionId}`] = record;
  }

  const nowParts = currentEpochDayHour();
  output.endpoints["GET /api/fixtures/updates/current-hour"] = await requestRecord(
    origin,
    headers,
    "GET",
    `/api/fixtures/updates/${nowParts.epochDay}/${nowParts.hourOfDay}`,
  );

  const selectedFixtures = pickFixtures(snapshotRecords);
  output.selectedFixtures = selectedFixtures.map((fixture) => ({
    fixtureId: Number(fixture.FixtureId || fixture.fixtureId),
    startTime: fixture.StartTime || fixture.startTime || null,
    competition: fixture.Competition || fixture.competition || null,
    participant1: fixture.Participant1 || fixture.participant1 || null,
    participant2: fixture.Participant2 || fixture.participant2 || null,
  }));

  for (const fixture of selectedFixtures.slice(0, 6)) {
    const fixtureId = Number(fixture.FixtureId || fixture.fixtureId);
    const fixtureParts = fixtureEpochDayHour(fixture);
    console.log(`Testing fixture ${fixtureId}...`);

    const scoresSnapshot = await requestRecord(origin, headers, "GET", `/api/scores/snapshot/${fixtureId}`);
    output.endpoints[`GET /api/scores/snapshot/${fixtureId}`] = scoresSnapshot;
    output.endpoints[`GET /api/scores/updates/${fixtureId}`] = await requestRecord(origin, headers, "GET", `/api/scores/updates/${fixtureId}`);
    output.endpoints[`GET /api/scores/historical/${fixtureId}`] = await requestRecord(origin, headers, "GET", `/api/scores/historical/${fixtureId}`);
    output.endpoints[`GET /api/scores/updates/${fixtureParts.epochDay}/${fixtureParts.hourOfDay}/0?fixtureId=${fixtureId}`] = await requestRecord(
      origin,
      headers,
      "GET",
      `/api/scores/updates/${fixtureParts.epochDay}/${fixtureParts.hourOfDay}/0`,
      { fixtureId },
    );

    const oddsSnapshot = await requestRecord(origin, headers, "GET", `/api/odds/snapshot/${fixtureId}`);
    output.endpoints[`GET /api/odds/snapshot/${fixtureId}`] = oddsSnapshot;
    output.endpoints[`GET /api/odds/updates/${fixtureId}`] = await requestRecord(origin, headers, "GET", `/api/odds/updates/${fixtureId}`);
    output.endpoints[`GET /api/odds/updates/${fixtureParts.epochDay}/${fixtureParts.hourOfDay}/0?fixtureId=${fixtureId}`] = await requestRecord(
      origin,
      headers,
      "GET",
      `/api/odds/updates/${fixtureParts.epochDay}/${fixtureParts.hourOfDay}/0`,
      { fixtureId },
    );

    output.endpoints[`GET /api/fixtures/validation?fixtureId=${fixtureId}`] = await requestRecord(
      origin,
      headers,
      "GET",
      "/api/fixtures/validation",
      { fixtureId },
    );

    const seq = findScoreSeq(scoresSnapshot.body);
    if (seq) {
      output.endpoints[`GET /api/scores/stat-validation?fixtureId=${fixtureId}&seq=${seq}&statKey=1`] = await requestRecord(
        origin,
        headers,
        "GET",
        "/api/scores/stat-validation",
        { fixtureId, seq, statKey: 1 },
      );
      output.endpoints[`GET /api/scores/stat-validation?fixtureId=${fixtureId}&seq=${seq}&statKeys=1,2`] = await requestRecord(
        origin,
        headers,
        "GET",
        "/api/scores/stat-validation",
        { fixtureId, seq, statKeys: "1,2" },
      );
    }

    const oddsMessage = findOddsMessage(oddsSnapshot.body);
    if (oddsMessage) {
      output.endpoints[`GET /api/odds/validation?fixtureId=${fixtureId}`] = await requestRecord(
        origin,
        headers,
        "GET",
        "/api/odds/validation",
        oddsMessage,
      );
    }
  }

  console.log("Testing global streams...");
  output.endpoints["GET /api/scores/stream"] = await streamRecord(origin, headers, "/api/scores/stream");
  output.endpoints["GET /api/odds/stream"] = await streamRecord(origin, headers, "/api/odds/stream");

  const endpointValues = Object.values(output.endpoints);
  const ok = endpointValues.filter((entry) => entry.ok).length;
  const failed = endpointValues.length - ok;
  const streamSummaries = ["/api/scores/stream", "/api/odds/stream"].map((pathName) => {
    const entry = output.endpoints[`GET ${pathName}`];
    return {
      path: pathName,
      ok: entry?.ok,
      status: entry?.status,
      elapsedMs: entry?.elapsedMs,
      eventsObserved: entry?.eventsObserved || 0,
      error: entry?.error || null,
    };
  });
  output.summary = {
    totalEndpoints: endpointValues.length,
    ok,
    failed,
    streams: streamSummaries,
  };
  if (!apiToken) output.conclusions.push("No TXLINE_CACHED_API_TOKEN was present; authenticated entitlement endpoints may fail with guest-only access.");
  for (const stream of streamSummaries) {
    if (!stream.ok || stream.eventsObserved === 0) {
      output.conclusions.push(`${stream.path} did not produce live events during the capture window.`);
    }
  }

  fs.writeFileSync(args.outputFile, JSON.stringify(output, null, 2));
  console.log(`Saved ${endpointValues.length} endpoint records to ${args.outputFile}`);
  console.log(JSON.stringify(output.summary, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
