/**
 * Verify TxLINE live moment coverage beyond goals/cards/substitutions.
 *
 * Writes: pitch/txline-live-moment-catalog-test.json
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const OUTPUT = path.resolve(__dirname, "../txline-live-moment-catalog-test.json");
const ENV_PATH = path.resolve(__dirname, "../app/.env.local");
const KNOWN_WORLD_CUP_FIXTURES = [18192996, 18193785, 18198205, 18202701, 18202783, 18209181, 18213979];
const TRACKED_ACTIONS = [
  "goal",
  "shot",
  "penalty",
  "penalty_outcome",
  "yellow_card",
  "red_card",
  "substitution",
  "corner",
  "free_kick",
  "throw_in",
  "goal_kick",
  "offside",
  "injury",
  "var",
  "var_end",
  "possession",
  "attack_possession",
  "danger_possession",
  "high_danger_possession",
  "safe_possession",
  "game_finalised",
];
const DETECT_KEYS = ["offside", "rating", "ratings", "playerRating", "playerRatings", "manOfTheMatch", "motm", "starPlayer", "bestPlayer"];

function main() {
  const env = readEnv();
  const origin = required(env, "TXLINE_API_ORIGIN").replace(/\/$/, "");
  const guestAuth = curlJson({ label: "POST /auth/guest/start", method: "POST", url: `${origin}/auth/guest/start` });
  const jwt = extractAuthToken(guestAuth.json);
  if (!jwt) {
    fs.writeFileSync(OUTPUT, JSON.stringify({
      generatedAt: new Date().toISOString(),
      origin,
      conclusion: "auth-token-not-returned",
      authEndpoint: summarizeResponse(guestAuth),
    }, null, 2));
    throw new Error(`TxLINE guest auth did not return a token. Evidence written to ${OUTPUT}`);
  }

  const headers = [["Authorization", `Bearer ${jwt}`], ["Accept", "application/json"]];
  const apiToken = optional(env, "TXLINE_CACHED_API_TOKEN");
  if (apiToken) headers.push(["X-Api-Token", apiToken]);

  const evidence = {
    generatedAt: new Date().toISOString(),
    origin,
    auth: {
      mode: apiToken ? "api-token" : "guest",
      hasApiToken: Boolean(apiToken),
      hasActiveTxSig: Boolean(optional(env, "TXLINE_ACTIVE_TX_SIG")),
      note: "Secret header values are redacted from saved curl commands.",
    },
    trackedActions: TRACKED_ACTIONS,
    detectOnlyFields: DETECT_KEYS,
    endpoints: [],
    fixturesChecked: [],
    actionTotals: {},
    detectedFields: {},
    capabilityEvidence: {
      lineupsSeen: 0,
      lineupPositionIdsSeen: 0,
      explicitFormationFieldsSeen: 0,
      substitutionsWithPlayerInOut: 0,
      injuries: 0,
      varEvents: 0,
      varEndEvents: 0,
      shots: 0,
      shotsWithCoordinates: 0,
      halftimeStatsEvents: 0,
    },
    capabilityConclusions: {
      shotCoordinates: "not_confirmed",
      formationChanges: "not_confirmed",
      halftimeStats: "not_confirmed",
    },
    sampleMoments: [],
    conclusion: "unknown",
    recommendation: "",
    partial: true,
  };
  writeEvidence(evidence);

  const fixtureSnapshot = curlJson({ label: "GET /api/fixtures/snapshot", method: "GET", url: `${origin}/api/fixtures/snapshot`, headers });
  evidence.endpoints.push(summarizeResponse(fixtureSnapshot));
  const override = Number(process.env.TXLINE_TEST_FIXTURE_ID || 0) || null;
  const fixtureLimit = Number(process.env.TXLINE_TEST_FIXTURE_LIMIT || 0) || null;
  const fixtureIds = Array.from(new Set([
    ...(override ? [override] : []),
    ...KNOWN_WORLD_CUP_FIXTURES,
    ...extractFixtureIds(fixtureSnapshot.json).slice(0, 30),
  ])).slice(0, fixtureLimit || undefined);

  for (const fixtureId of fixtureIds) {
    const fixtureEvidence = {
      fixtureId,
      endpoints: [],
      eventCount: 0,
      actionsSeen: {},
      detectedFields: {},
      resolvedPlayerMoments: 0,
      capabilityEvidence: {
        lineupsSeen: 0,
        lineupPositionIdsSeen: 0,
        explicitFormationFieldsSeen: 0,
        substitutionsWithPlayerInOut: 0,
        injuries: 0,
        varEvents: 0,
        varEndEvents: 0,
        shots: 0,
        shotsWithCoordinates: 0,
        halftimeStatsEvents: 0,
      },
    };
    const allEvents = [];
    for (const suffix of ["snapshot", "historical", "updates"]) {
      const response = curlJson({
        label: `GET /api/scores/${suffix}/${fixtureId}`,
        method: "GET",
        url: `${origin}/api/scores/${suffix}/${fixtureId}`,
        headers,
      });
      const summary = summarizeResponse(response);
      fixtureEvidence.endpoints.push(summary);
      evidence.endpoints.push(summary);
      allEvents.push(...extractEvents(response.json));
    }

    const events = dedupeEvents(allEvents);
    const playerMap = buildPlayerMap(events);
    fixtureEvidence.eventCount = events.length;
    for (const event of events) {
      const eventData = normalizeEventData(event);
      const action = String(eventData.Action ?? event.Action ?? event.action ?? "unknown");
      fixtureEvidence.actionsSeen[action] = (fixtureEvidence.actionsSeen[action] || 0) + 1;
      evidence.actionTotals[action] = (evidence.actionTotals[action] || 0) + 1;
      detectFields(event, fixtureEvidence.detectedFields);
      detectFields(event, evidence.detectedFields);
      recordCapabilities(event, fixtureEvidence.capabilityEvidence);
      recordCapabilities(event, evidence.capabilityEvidence);
      if (TRACKED_ACTIONS.includes(action)) {
        const data = eventData;
        const playerIds = [data.PlayerId, data.PlayerInId, data.PlayerOutId].filter(Boolean);
        const players = playerIds.map((id) => ({ id, name: playerMap.get(Number(id)) || null }));
        if (players.some((player) => player.name)) fixtureEvidence.resolvedPlayerMoments += 1;
        if (evidence.sampleMoments.length < 40) {
          evidence.sampleMoments.push({
            fixtureId,
            seq: event.Seq ?? event.seq,
            action,
            minute: data.Minutes ?? Math.floor(((event.Clock || {}).Seconds || 0) / 60),
            participant: data.Participant ?? event.Participant,
            players,
            dataSoccerKeys: Object.keys(data).sort(),
            scorePresent: Boolean(event.ScoreSoccer),
            coordinateKeys: coordinateKeys(data),
          });
        }
      }
    }
    evidence.fixturesChecked.push(fixtureEvidence);
    writeEvidence(evidence);
  }

  const trackedFound = TRACKED_ACTIONS.filter((action) => evidence.actionTotals[action] > 0);
  const detectFound = Object.keys(evidence.detectedFields).filter((key) => evidence.detectedFields[key] > 0);
  evidence.capabilityConclusions = {
    shotCoordinates: evidence.capabilityEvidence.shotsWithCoordinates > 0 ? "confirmed" : "not_confirmed",
    formationChanges: evidence.capabilityEvidence.explicitFormationFieldsSeen > 0
      ? "explicit"
      : evidence.capabilityEvidence.lineupPositionIdsSeen > 0
        ? "inferred_only"
        : "not_confirmed",
    halftimeStats: evidence.capabilityEvidence.halftimeStatsEvents > 0 ? "confirmed" : "not_confirmed",
  };
  evidence.conclusion = detectFound.some((key) => /rating|motm|manOfTheMatch|bestPlayer|starPlayer/i.test(key))
    ? "ratings-or-motm-fields-detected"
    : trackedFound.length
      ? "team-and-player-attributed-live-moments-detected-no-rating-or-motm"
      : "no-tracked-live-moment-actions-detected";
  evidence.recommendation = "Use tracked actions for Pulse/social cards. Render rating/MOTM/offside only when detectedFields confirms live coverage; never use these moments to enable player-stat betting.";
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

function extractAuthToken(payload) {
  return payload?.token
    || payload?.accessToken
    || payload?.jwt
    || payload?.data?.token
    || payload?.data?.accessToken
    || payload?.auth?.token
    || payload?.auth?.accessToken
    || "";
}

function curlJson({ label, method, url, headers = [] }) {
  const args = ["-sS", "-X", method, "-w", "\n__HTTP_STATUS__:%{http_code}", url];
  for (const [key, value] of headers) args.push("-H", `${key}: ${value}`);
  const startedAt = Date.now();
  const result = spawnSync("curl", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 30000 });
  const output = result.stdout || "";
  const marker = "\n__HTTP_STATUS__:";
  const markerIndex = output.lastIndexOf(marker);
  const bodyText = markerIndex === -1 ? output : output.slice(0, markerIndex);
  const status = markerIndex === -1 ? null : Number(output.slice(markerIndex + marker.length).trim());
  let json = null;
  let parseError = null;
  try { json = bodyText ? JSON.parse(bodyText) : null; } catch (error) { parseError = error.message; }
  return {
    label,
    command: ["curl", "-sS", "-X", method, ...headers.flatMap(([key]) => ["-H", `${key}: <redacted>`]), url].join(" "),
    status,
    ok: Boolean(status && status >= 200 && status < 300 && !result.error),
    durationMs: Date.now() - startedAt,
    stderr: result.stderr ? sanitizeText(result.stderr) : null,
    error: result.error?.message || null,
    parseError,
    json,
    bodyPreview: sanitizeText(bodyText).slice(0, 1200),
  };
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
    eventCount: events.length,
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
  return events.filter((event) => {
    const key = `${event.FixtureId ?? event.fixtureId}:${event.Seq ?? event.seq}:${event.Id ?? event.id}:${event.Action ?? event.action}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildPlayerMap(events) {
  const byId = new Map();
  for (const event of events) {
    for (const group of normalizeArray(event.Lineups ?? event.lineups)) {
      const groupName = group.preferredName || group.PreferredName;
      for (const player of normalizeArray(group.lineups ?? group.Lineups ?? group.players ?? group.Players)) {
        const id = Number(player.playerId ?? player.PlayerId);
        const name = player.preferredName || player.PreferredName || player.name || player.Name || groupName;
        if (id && name) byId.set(id, name);
      }
    }
    for (const player of normalizeArray(event.PlayerStats ?? event.playerStats)) {
      const id = Number(player.PlayerId ?? player.playerId);
      const name = player.PreferredName || player.preferredName || player.Name || player.name;
      if (id && name) byId.set(id, name);
    }
  }
  return byId;
}

function normalizeArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : typeof value === "object" ? Object.values(value) : [];
}

function detectFields(value, out, prefix = "") {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (DETECT_KEYS.some((needle) => key.toLowerCase().includes(needle.toLowerCase()))) {
      const path = prefix ? `${prefix}.${key}` : key;
      out[path] = (out[path] || 0) + 1;
    }
    if (child && typeof child === "object") detectFields(child, out, prefix ? `${prefix}.${key}` : key);
  }
}

function recordCapabilities(event, out) {
  const data = normalizeEventData(event);
  const action = String(data.Action ?? event.Action ?? event.action ?? "unknown");
  const normalized = action.trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();
  const lineups = normalizeArray(event.Lineups ?? event.lineups);
  if (lineups.length > 0) out.lineupsSeen += 1;
  if (lineups.some((group) => normalizeArray(group.lineups ?? group.Lineups ?? group.players ?? group.Players ?? group).some((player) => player.positionId || player.PositionId))) {
    out.lineupPositionIdsSeen += 1;
  }
  if (hasDeepKey(event, /formation/i)) out.explicitFormationFieldsSeen += 1;
  if (normalized === "substitution" && (data.PlayerInId || data.playerInId) && (data.PlayerOutId || data.playerOutId)) out.substitutionsWithPlayerInOut += 1;
  if (normalized === "injury") out.injuries += 1;
  if (normalized === "var") out.varEvents += 1;
  if (normalized === "var_end") out.varEndEvents += 1;
  if (normalized === "shot") {
    out.shots += 1;
    if (coordinateKeys(data).length > 0) out.shotsWithCoordinates += 1;
  }
  if (hasHalftimeScore(event)) out.halftimeStatsEvents += 1;
}

function normalizeEventData(event) {
  if (event.DataSoccer) return event.DataSoccer;
  const data = event.Data || {};
  if (data.New && typeof data.New === "object") return { ...data.New, Action: data.Action || data.New.Action };
  return data;
}

function coordinateKeys(value, prefix = "") {
  if (!value || typeof value !== "object") return [];
  const keys = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (/^(x|y|xg|x_g|coordinate|coordinates|location|position)$/i.test(key)) keys.push(path);
    if (child && typeof child === "object") keys.push(...coordinateKeys(child, path));
  }
  return keys;
}

function hasDeepKey(value, pattern) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, child]) => pattern.test(key) || hasDeepKey(child, pattern));
}

function hasHalftimeScore(event) {
  const score = event.ScoreSoccer || event.Score;
  return Boolean(
    score?.Participant1?.HT ||
    score?.Participant2?.HT ||
    score?.Participant1?.H1 ||
    score?.Participant2?.H1
  );
}

function sanitizeText(text) {
  return String(text || "")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer <redacted>")
    .replace(/X-Api-Token:\s*[A-Za-z0-9._-]+/gi, "X-Api-Token: <redacted>");
}

main();
