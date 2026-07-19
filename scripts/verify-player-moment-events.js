/**
 * Verify whether TxLINE score payloads expose player-attributed live moments.
 *
 * This intentionally shells out to curl so the saved evidence reflects the
 * exact endpoint calls we can reproduce outside Node clients.
 *
 * Writes: pitch/txline-player-moment-events-test.json
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const OUTPUT = path.resolve(__dirname, "../txline-player-moment-events-test.json");
const ENV_PATH = path.resolve(__dirname, "../app/.env.local");
const KNOWN_WORLD_CUP_FIXTURES = [18192996, 18193785, 18198205, 18202701, 18202783, 18209181, 18213979];
const MOMENT_ACTIONS = new Set(["goal", "yellow_card", "red_card", "substitution"]);

function main() {
  const env = readEnv();
  const origin = required(env, "TXLINE_API_ORIGIN").replace(/\/$/, "");
  const guestAuth = curlJson({
    label: "POST /auth/guest/start",
    method: "POST",
    url: `${origin}/auth/guest/start`,
  });
  const jwt = guestAuth.json?.token;
  if (!jwt) throw new Error("TxLINE guest auth did not return a token.");

  const headers = [
    ["Authorization", `Bearer ${jwt}`],
    ["Accept", "application/json"],
  ];
  const apiToken = optional(env, "TXLINE_CACHED_API_TOKEN");
  const activeTxSig = optional(env, "TXLINE_ACTIVE_TX_SIG");
  if (apiToken) headers.push(["X-Api-Token", apiToken]);

  const evidence = {
    generatedAt: new Date().toISOString(),
    origin,
    auth: {
      mode: apiToken ? "api-token" : "guest",
      hasApiToken: Boolean(apiToken),
      hasActiveTxSig: Boolean(activeTxSig),
      note: "Authorization and X-Api-Token values are redacted. Curl commands are saved without secret header values.",
    },
    docsFinding: {
      eventFields: {
        goal: "Data.PlayerId / DataSoccer.PlayerId identifies the scorer when applicable.",
        yellowCard: "Data.PlayerId / DataSoccer.PlayerId identifies the booked player.",
        redCard: "Data.PlayerId / DataSoccer.PlayerId identifies the sent-off player; Type may distinguish straight red vs second yellow.",
        substitution: "Data.PlayerInId and Data.PlayerOutId identify players entering/leaving.",
        lineups: "Lineup payloads expose fixturePlayerId/playerId plus player preferredName/normativeId depending on endpoint shape.",
      },
      settlementBoundary: "These player-attributed moments are social/live-context data. They do not make player-stat betting proof-supported.",
    },
    endpoints: [],
    fixturesChecked: [],
    playerMoments: [],
    conclusion: "unknown",
    partial: true,
  };
  writeEvidence(evidence);

  const fixtureSnapshot = curlJson({
    label: "GET /api/fixtures/snapshot",
    method: "GET",
    url: `${origin}/api/fixtures/snapshot`,
    headers,
  });
  evidence.endpoints.push(summarizeResponse(fixtureSnapshot));

  const snapshotFixtureIds = extractFixtureIds(fixtureSnapshot.json);
  const override = Number(process.env.TXLINE_TEST_FIXTURE_ID || 0) || null;
  const fixtureLimit = Number(process.env.TXLINE_TEST_FIXTURE_LIMIT || 0) || null;
  const fixtureIds = Array.from(new Set([
    ...(override ? [override] : []),
    ...KNOWN_WORLD_CUP_FIXTURES,
    ...snapshotFixtureIds.slice(0, 20),
  ])).filter(Boolean).slice(0, fixtureLimit || undefined);

  for (const fixtureId of fixtureIds) {
    const fixtureEvidence = {
      fixtureId,
      endpoints: [],
      eventCount: 0,
      lineupPlayerCount: 0,
      momentCount: 0,
      resolvedMomentCount: 0,
      actionsSeen: {},
    };

    const calls = [
      {
        label: `GET /api/scores/snapshot/${fixtureId}`,
        url: `${origin}/api/scores/snapshot/${fixtureId}`,
      },
      {
        label: `GET /api/scores/historical/${fixtureId}`,
        url: `${origin}/api/scores/historical/${fixtureId}`,
      },
      {
        label: `GET /api/scores/updates/${fixtureId}`,
        url: `${origin}/api/scores/updates/${fixtureId}`,
      },
    ];

    const allEvents = [];
    for (const call of calls) {
      const response = curlJson({ label: call.label, method: "GET", url: call.url, headers });
      const summary = summarizeResponse(response);
      fixtureEvidence.endpoints.push(summary);
      evidence.endpoints.push(summary);
      allEvents.push(...extractEvents(response.json));
    }

    const dedupedEvents = dedupeEvents(allEvents);
    const playerMap = buildPlayerMap(dedupedEvents);
    const moments = extractPlayerMoments(dedupedEvents, playerMap, fixtureId);
    for (const event of dedupedEvents) {
      const action = String(event.Action ?? event.action ?? event.DataSoccer?.Action ?? event.Data?.Action ?? "unknown");
      fixtureEvidence.actionsSeen[action] = (fixtureEvidence.actionsSeen[action] || 0) + 1;
    }

    fixtureEvidence.eventCount = dedupedEvents.length;
    fixtureEvidence.lineupPlayerCount = playerMap.count;
    fixtureEvidence.momentCount = moments.length;
    fixtureEvidence.resolvedMomentCount = moments.filter((moment) => moment.players.some((player) => player.name)).length;
    evidence.fixturesChecked.push(fixtureEvidence);
    evidence.playerMoments.push(...moments.slice(0, 24));
    writeEvidence(evidence);
  }

  const hasPlayerMoment = evidence.fixturesChecked.some((fixture) => fixture.momentCount > 0);
  const hasResolvedMoment = evidence.fixturesChecked.some((fixture) => fixture.resolvedMomentCount > 0);
  evidence.conclusion = hasResolvedMoment
    ? "player-attributed-live-moments-name-resolved"
    : hasPlayerMoment
      ? "player-id-live-moments-found-name-resolution-not-confirmed"
      : "no-player-attributed-live-moments-in-tested-fixtures";
  evidence.recommendation = hasPlayerMoment
    ? "Use these events for Pulse/social share cards. Keep them informational and separate from settlement proofs."
    : "Keep the parser ready for goal/card/substitution player IDs, but do not promise player-attributed live moment cards until matching event coverage appears in tested fixtures.";
  evidence.partial = false;

  writeEvidence(evidence);
  console.log(`Wrote ${OUTPUT}`);
  console.log(`Conclusion: ${evidence.conclusion}`);
}

function writeEvidence(evidence) {
  fs.writeFileSync(OUTPUT, JSON.stringify(evidence, null, 2));
}

function readEnv() {
  if (!fs.existsSync(ENV_PATH)) throw new Error(`Cannot find ${ENV_PATH}`);
  return fs.readFileSync(ENV_PATH, "utf8").split("\n").reduce((acc, line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return acc;
    const index = trimmed.indexOf("=");
    if (index === -1) return acc;
    acc[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, "");
    return acc;
  }, {});
}

function optional(env, key) {
  return process.env[key] || env[key] || "";
}

function required(env, key) {
  const value = optional(env, key);
  if (!value) throw new Error(`${key} is not set in shell or app/.env.local`);
  return value;
}

function curlJson({ label, method, url, headers = [] }) {
  const args = ["-sS", "-X", method, "-w", "\n__HTTP_STATUS__:%{http_code}", url];
  for (const [key, value] of headers) {
    args.push("-H", `${key}: ${value}`);
  }
  const startedAt = Date.now();
  const result = spawnSync("curl", args, {
    encoding: "utf8",
    maxBuffer: 24 * 1024 * 1024,
    timeout: 30000,
  });
  const command = ["curl", "-sS", "-X", method, ...redactedHeaderArgs(headers), url].join(" ");
  const output = result.stdout || "";
  const marker = "\n__HTTP_STATUS__:";
  const markerIndex = output.lastIndexOf(marker);
  const bodyText = markerIndex === -1 ? output : output.slice(0, markerIndex);
  const status = markerIndex === -1 ? null : Number(output.slice(markerIndex + marker.length).trim());
  let json = null;
  let parseError = null;
  try {
    json = bodyText ? JSON.parse(bodyText) : null;
  } catch (error) {
    parseError = error.message;
  }
  return {
    label,
    command,
    status,
    ok: Boolean(status && status >= 200 && status < 300 && !result.error),
    durationMs: Date.now() - startedAt,
    stderr: result.stderr ? sanitizeText(result.stderr) : null,
    error: result.error?.message || null,
    parseError,
    json,
    bodyPreview: sanitizeText(bodyText).slice(0, 1400),
  };
}

function redactedHeaderArgs(headers) {
  return headers.flatMap(([key]) => ["-H", `${key}: <redacted>`]);
}

function summarizeResponse(response) {
  const events = extractEvents(response.json);
  return {
    label: response.label,
    command: response.command,
    status: response.status,
    ok: response.ok,
    durationMs: response.durationMs,
    parseError: response.parseError,
    error: response.error || response.stderr,
    shape: response.json === null ? "null" : Array.isArray(response.json) ? "array" : typeof response.json,
    count: Array.isArray(response.json) ? response.json.length : events.length || null,
    eventCount: events.length,
    firstEventShape: events[0] ? Object.fromEntries(Object.keys(events[0]).slice(0, 30).map((key) => [key, typeof events[0][key]])) : null,
    bodyPreview: response.bodyPreview,
  };
}

function extractFixtureIds(payload) {
  const fixtures = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return fixtures.map((fixture) => Number(fixture.FixtureId ?? fixture.fixtureId)).filter(Boolean);
}

function extractEvents(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.events)) return payload.events;
  if (Array.isArray(payload?.updates)) return payload.updates;
  return [];
}

function dedupeEvents(events) {
  const seen = new Set();
  const out = [];
  for (const event of events) {
    const key = `${event.FixtureId ?? event.fixtureId}:${event.Seq ?? event.seq}:${event.Id ?? event.id}:${event.Action ?? event.action}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  return out;
}

function buildPlayerMap(events) {
  const byId = new Map();
  let count = 0;
  for (const event of events) {
    const lineupGroups = normalizeArray(event.Lineups ?? event.lineups ?? event.PlayersLiningUp ?? event.playersLiningUp);
    for (const group of lineupGroups) {
      const players = normalizeArray(group.lineups ?? group.Lineups ?? group.players ?? group.Players ?? group);
      for (const item of players) {
        const nestedPlayer = item.player ?? item.Player ?? {};
        const ids = [
          item.fixturePlayerId,
          item.FixturePlayerId,
          item.playerId,
          item.PlayerId,
          nestedPlayer.fixturePlayerId,
          nestedPlayer.FixturePlayerId,
          nestedPlayer.normativeId,
          nestedPlayer.NormativeId,
          group.normativeId,
          group.NormativeId,
        ].map(Number).filter(Boolean);
        const name = item.preferredName || item.PreferredName || nestedPlayer.preferredName || nestedPlayer.PreferredName || group.preferredName || group.PreferredName;
        if (ids.length === 0 && !name) continue;
        count += 1;
        for (const id of ids) {
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              name: name || null,
              participant: Number(item.participant ?? item.Participant ?? group.participant ?? group.Participant) || null,
              jerseyNumber: item.jerseyNumber ?? item.JerseyNumber ?? null,
              positionCode: item.positionCode ?? item.PositionCode ?? null,
            });
          }
        }
      }
    }
  }
  return { byId, count };
}

function normalizeArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === "object") return Object.values(value);
  return [];
}

function extractPlayerMoments(events, playerMap, fixtureId) {
  return events.flatMap((event) => {
    const action = String(event.Action ?? event.action ?? event.DataSoccer?.Action ?? event.Data?.Action ?? "").toLowerCase();
    if (!MOMENT_ACTIONS.has(action)) return [];
    const data = event.DataSoccer ?? event.Data ?? {};
    const playerIds = [];
    if (data.PlayerId || event.PlayerId) playerIds.push({ role: "player", id: Number(data.PlayerId ?? event.PlayerId) });
    if (data.PlayerInId || event.PlayerInId) playerIds.push({ role: "player_in", id: Number(data.PlayerInId ?? event.PlayerInId) });
    if (data.PlayerOutId || event.PlayerOutId) playerIds.push({ role: "player_out", id: Number(data.PlayerOutId ?? event.PlayerOutId) });
    const players = playerIds.map(({ role, id }) => ({
      role,
      id,
      name: playerMap.byId.get(id)?.name || null,
      participant: playerMap.byId.get(id)?.participant ?? (Number(data.Participant ?? event.Participant) || null),
    }));
    return [{
      fixtureId: Number(event.FixtureId ?? event.fixtureId ?? fixtureId),
      seq: event.Seq ?? event.seq ?? null,
      action,
      timestamp: event.Ts ?? event.ts ?? null,
      clockSeconds: event.Clock?.Seconds ?? event.clock?.seconds ?? null,
      participant: data.Participant ?? event.Participant ?? null,
      type: data.Type ?? data.GoalType ?? data.Color ?? null,
      players,
      rawDataSample: {
        PlayerId: data.PlayerId ?? event.PlayerId ?? null,
        PlayerInId: data.PlayerInId ?? event.PlayerInId ?? null,
        PlayerOutId: data.PlayerOutId ?? event.PlayerOutId ?? null,
        GoalType: data.GoalType ?? null,
        Type: data.Type ?? null,
      },
    }];
  });
}

function sanitizeText(value) {
  return String(value)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer <redacted>")
    .replace(/X-Api-Token:\s*[A-Za-z0-9._-]+/gi, "X-Api-Token: <redacted>");
}

try {
  main();
} catch (error) {
  const failure = {
    generatedAt: new Date().toISOString(),
    conclusion: "script-failed",
    error: error.message,
  };
  fs.writeFileSync(OUTPUT, JSON.stringify(failure, null, 2));
  console.error(error.message);
  process.exit(1);
}
