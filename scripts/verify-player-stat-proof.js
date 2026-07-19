/**
 * Probe whether TxLINE player-stat proof mapping is end-to-end usable.
 *
 * Writes sanitized results to pitch/txline-player-proof-test.json.
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

const OUTPUT = path.resolve(__dirname, "../txline-player-proof-test.json");
const TEAM_STAT_KEYS = [1, 2, 3, 4, 5, 6, 7, 8];
const PLAYER_KEY_CANDIDATES = [10001, 10002, 10003, 10004, 20001, 20002, 20003, 20004];
const KNOWN_SCORE_FIXTURES = [18192996, 18193785, 18198205, 18202701, 18202783, 18209181, 18213979];

async function main() {
  const origin = txlineOrigin();
  const auth = await getTxlineAuth(axios, origin);
  const fixtureOverride = Number(process.env.TXLINE_TEST_FIXTURE_ID || 0) || null;
  const result = {
    generatedAt: new Date().toISOString(),
    origin,
    auth: {
      mode: auth.apiToken ? "api-token" : "guest",
      hasActiveTxSig: Boolean(auth.activeTxSig),
      hasApiToken: Boolean(auth.apiToken),
    },
    docsFinding: {
      documentedTeamStatKeys: TEAM_STAT_KEYS,
      documentedPlayerStatKeyFormula: null,
      note: "Local docs define team/period stat keys only; player event fields exist, but no player stat-key formula was found.",
    },
    proofSummary: {
      singleTeamStatProof: "unknown",
      twoTeamStatProof: "unknown",
      playerStatProof: "unknown",
    },
    fixturesChecked: [],
    proofAttempts: [],
    conclusion: "unknown",
  };

  const fixtures = fixtureOverride
    ? [{ FixtureId: fixtureOverride }]
    : await fetchJson(`${origin}/api/fixtures/snapshot`, auth.headers).catch(() => []);

  const fixtureIds = Array.from(new Set([
    ...KNOWN_SCORE_FIXTURES,
    ...fixtures.slice(0, 12).map((fixture) => Number(fixture.FixtureId ?? fixture.fixtureId)).filter(Boolean),
  ]));
  const candidateFixtures = fixtureIds.map((FixtureId) => ({ FixtureId }));
  for (const fixture of candidateFixtures) {
    const fixtureId = Number(fixture.FixtureId ?? fixture.fixtureId);
    if (!fixtureId) continue;
    const snapshot = await fetchJson(`${origin}/api/scores/snapshot/${fixtureId}`, auth.headers).catch((error) => ({ error: error.message }));
    const events = Array.isArray(snapshot) ? snapshot : [];
    const playerEvents = events.filter(hasPlayerSignal);
    const last = events[events.length - 1];
    const statsKeys = Object.keys(last?.Stats || last?.stats || {});
    const checked = {
      fixtureId,
      eventCount: events.length,
      lastSeq: last?.Seq ?? last?.seq ?? null,
      hasPlayerStatsArray: events.some((event) => Array.isArray(event.PlayerStats) && event.PlayerStats.length > 0),
      playerEventCount: playerEvents.length,
      firstPlayerEvent: sanitizeEvent(playerEvents[0]),
      lastStatsKeys: statsKeys.slice(0, 24),
    };
    result.fixturesChecked.push(checked);
    if (events.length > 0 && checked.lastSeq !== null) {
      await runProofAttempts(origin, auth.headers, fixtureId, checked.lastSeq, playerEvents[0] || null, result.proofAttempts);
      break;
    }
  }

  const teamProofOk = result.proofAttempts.some((attempt) => attempt.kind === "team-stat-control" && attempt.ok);
  const twoTeamProofOk = result.proofAttempts.some((attempt) => attempt.kind.includes("two-stat") && attempt.ok);
  const playerProofOk = result.proofAttempts.some((attempt) => attempt.kind === "player-stat-candidate" && attempt.ok);
  result.proofSummary = {
    singleTeamStatProof: teamProofOk ? "verified" : "not_verified",
    twoTeamStatProof: twoTeamProofOk ? "verified" : "not_verified",
    playerStatProof: playerProofOk ? "verified" : "not_verified",
  };
  result.conclusion = playerProofOk
    ? "verified-player-stat-proof"
    : teamProofOk
      ? "team-stat-proof-verified-player-stat-mapping-not-verified"
      : "proof-endpoint-not-verified";

  fs.writeFileSync(OUTPUT, JSON.stringify(result, null, 2));
  console.log(`Wrote ${OUTPUT}`);
  console.log(`Conclusion: ${result.conclusion}`);
}

async function runProofAttempts(origin, headers, fixtureId, seq, playerEvent, out) {
  out.push(await proofAttempt(origin, headers, {
    kind: "team-stat-control",
    fixtureId,
    seq,
    statKey: 1,
  }));

  out.push(await proofAttempt(origin, headers, {
    kind: "team-stat-legacy-two-stat-candidate",
    fixtureId,
    seq,
    statKey: 1,
    statKey2: 2,
  }));

  out.push(await proofAttempt(origin, headers, {
    kind: "team-stat-v2-two-stat-candidate",
    fixtureId,
    seq,
    statKeys: "1,2",
  }));

  const playerId = playerEvent?.DataSoccer?.PlayerId ?? playerEvent?.PlayerId ?? null;
  for (const statKey of PLAYER_KEY_CANDIDATES) {
    out.push(await proofAttempt(origin, headers, {
      kind: "player-stat-candidate",
      fixtureId,
      seq,
      statKey,
      playerId,
    }));
  }

  out.push(await proofAttempt(origin, headers, {
    kind: "v2-player-key-candidates",
    fixtureId,
    seq,
    statKeys: PLAYER_KEY_CANDIDATES.join(","),
    playerId,
  }));
}

async function proofAttempt(origin, headers, attempt) {
  const params = new URLSearchParams({
    fixtureId: String(attempt.fixtureId),
    seq: String(attempt.seq),
  });
  if (attempt.statKey !== undefined) params.set("statKey", String(attempt.statKey));
  if (attempt.statKey2 !== undefined) params.set("statKey2", String(attempt.statKey2));
  if (attempt.statKeys !== undefined) params.set("statKeys", attempt.statKeys);
  try {
    const data = await fetchJson(`${origin}/api/scores/stat-validation?${params.toString()}`, headers);
    return {
      ...attempt,
      ok: true,
      status: 200,
      responseShape: Array.isArray(data) ? "array" : typeof data,
      statToProve: data.statToProve || null,
      statsToProve: data.statsToProve || null,
      hasMainTreeProof: Array.isArray(data.mainTreeProof) && data.mainTreeProof.length > 0,
      hasSubTreeProof: Array.isArray(data.subTreeProof) && data.subTreeProof.length > 0,
    };
  } catch (error) {
    return {
      ...attempt,
      ok: false,
      status: error.response?.status || "ERR",
      error: String(error.response?.data || error.message).slice(0, 240),
    };
  }
}

async function fetchJson(url, headers) {
  const res = await axios.get(url, { headers, timeout: 20000 });
  return res.data;
}

function hasPlayerSignal(event) {
  return Boolean(
    event?.DataSoccer?.PlayerId ||
    event?.DataSoccer?.PlayerInId ||
    event?.DataSoccer?.PlayerOutId ||
    event?.PlayerId ||
    (Array.isArray(event?.PlayerStats) && event.PlayerStats.length > 0)
  );
}

function sanitizeEvent(event) {
  if (!event) return null;
  return {
    fixtureId: event.FixtureId ?? event.fixtureId,
    seq: event.Seq ?? event.seq,
    action: event.Action ?? event.action,
    ts: event.Ts ?? event.ts,
    dataSoccer: event.DataSoccer ? {
      playerId: event.DataSoccer.PlayerId,
      playerInId: event.DataSoccer.PlayerInId,
      playerOutId: event.DataSoccer.PlayerOutId,
      participant: event.DataSoccer.Participant,
      type: event.DataSoccer.Type,
      outcome: event.DataSoccer.Outcome,
    } : null,
    playerStatsSample: Array.isArray(event.PlayerStats) ? event.PlayerStats.slice(0, 3) : null,
  };
}

main().catch((error) => {
  const failure = {
    generatedAt: new Date().toISOString(),
    conclusion: "script-failed",
    error: error.message,
  };
  fs.writeFileSync(OUTPUT, JSON.stringify(failure, null, 2));
  console.error(error.message);
  process.exit(1);
});
