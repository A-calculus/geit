import { assert } from "chai";
import { buildCanonicalScoutMarkets, fixtureIdFromScoutPoolId, SCOUT_MARKET_TEMPLATES } from "../app/src/lib/scout-market-catalog";
import { buildPoolAuditTrail, buildTrendWindows } from "../app/src/lib/scout-analytics";
import { buildTrendStatus, dedupeLiveAlerts, groupMatchWinnerMarkets, matchesMarketStatus, mergeLivePulse } from "../app/src/lib/scout-consumer";
import { buildScoutProbabilityTrend, buildScoutQuote } from "../app/src/lib/scout-quotes";
import { buildHistoricalReplay, buildReplayCheckpoints, historyWindowForFixture, selectHistoricalFixtures, selectReplayDisplayMoments } from "../app/src/lib/feed/history";
import { buildWarmFixtureFromEvents } from "../app/src/lib/feed/warm";
import { buildFixtureStartEpochDays } from "../app/src/lib/feed/fixture-windows";
import { selectPulseFixtures } from "../app/src/lib/feed/fixture-selectors";
import type { OddsMarket } from "../app/src/lib/feed/odds";
import { rawToColdFixture } from "../app/src/lib/feed/db-store";
import type { RawScoreEvent } from "../app/src/lib/txline-types";
import { GEIT_DEMO_FIXTURE_ID, getGeitDemoColdFixture, getGeitDemoOddsSnapshot, getGeitDemoRecentOdds, getGeitDemoWarmFixture, isGeitDemoFixtureId } from "../app/src/data/geit-demo-live-match";
import { readTtlCache, writeTtlCache } from "../app/src/lib/ttl-cache";
import { formatMatchKickoffLabel } from "../app/src/lib/time-format";
import { resolveMarketAvailability } from "../app/src/lib/scout-availability";
import { buildHalftimeSummary, buildLineupShape, buildMatchFlowCard, isHapticEligible } from "../app/src/lib/companion-fields";
import { proofTierLabel } from "../app/src/lib/scout-proof-tier";

describe("SCOUT stabilization", () => {
  const historyConfig = {
    lookbackDays: 14,
    recentSnapshotHours: 6,
  };
  const fixture = {
    fixtureId: 18193785,
    home: { name: "Argentina" },
    away: { name: "France" },
    competition: "World Cup",
    kickoffIso: "2026-07-18T20:00:00.000Z",
    phase: "upcoming" as const,
  };

  it("builds deterministic supported markets only", () => {
    const first = buildCanonicalScoutMarkets([fixture]);
    const second = buildCanonicalScoutMarkets([fixture]);

    assert.deepEqual(first.map((market) => market.id), second.map((market) => market.id));
    assert.isAtLeast(first.length, 1);
    assert.isFalse(first.some((market) => market.templateKey?.includes("experimental")));
    assert.equal(first[0].id, fixture.fixtureId * 100 + 11);
  });

  it("decodes fixture id from deterministic SCOUT pool ids", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    assert.equal(fixtureIdFromScoutPoolId(homeWin.id), fixture.fixtureId);
    assert.equal(fixtureIdFromScoutPoolId(99), null);
  });

  it("keeps finished matches out of Pulse active fixtures", () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const live = {
      ...coldFixtureForHistory(7001, now - 60 * 60_000),
      startTime: now - 60 * 60_000,
      kickoffIso: new Date(now - 60 * 60_000).toISOString(),
      phase: "live" as const,
      isLive: true,
      minutesUntilKickoff: -60,
    };
    const upcoming = {
      ...coldFixtureForHistory(7002, now + 60 * 60_000),
      startTime: now + 60 * 60_000,
      kickoffIso: new Date(now + 60 * 60_000).toISOString(),
      phase: "upcoming" as const,
      isLive: false,
      minutesUntilKickoff: 60,
    };
    const finished = coldFixtureForHistory(7003, now - 24 * 60 * 60_000);
    const selected = selectPulseFixtures([finished, upcoming, live], [{ name: "Alpha" }]);

    assert.deepEqual(selected.map((item) => item.fixtureId), [7001, 7002]);
  });

  it("loads player spotlight templates from JSON but keeps them non-bettable", () => {
    const playerTemplate = SCOUT_MARKET_TEMPLATES.find((template) => template.templateKey === "player_goal_spotlight");
    assert.exists(playerTemplate);
    assert.equal(playerTemplate?.playerCentric?.bettable, false);
    const bettable = buildCanonicalScoutMarkets([fixture]);
    assert.isFalse(bettable.some((market) => market.templateKey === "player_goal_spotlight"));
  });

  it("normalizes TxLINE 1X2 StablePrice into a YES quote", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const odds: OddsMarket[] = [{
      superOddsType: "1X2_PARTICIPANT_RESULT",
      marketPeriod: null,
      marketParameters: null,
      inRunning: false,
      priceNames: ["part1", "draw", "part2"],
      prices: [2000, 3000, 5000],
      stablePrices: [50, 25, 25],
      ts: Date.now(),
    }];

    const quote = buildScoutQuote(homeWin, { odds, totalA: 0, totalB: 0 });
    assert.equal(Math.round(quote.probability * 100), 50);
    assert.equal(quote.marketSource, "txline_stable_price");
    assert.equal(quote.stale, false);
  });

  it("blends pool depth without allowing zero or 100 percent quotes", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const quote = buildScoutQuote(homeWin, { totalA: 10_000, totalB: 0 });

    assert.isBelow(quote.probability, 1);
    assert.isAbove(quote.probability, 0.5);
    assert.equal(quote.marketSource, "pool_depth");
  });

  it("builds a TxLINE odds probability trend from historical points", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const now = Date.now();
    const odds: OddsMarket[] = [
      oddsPoint(now - 600_000, [45, 30, 25]),
      oddsPoint(now - 300_000, [50, 28, 22]),
      oddsPoint(now, [55, 25, 20]),
    ];

    const trend = buildScoutProbabilityTrend(homeWin, odds);
    assert.equal(trend.points.length, 3);
    assert.equal(trend.direction, "up");
    assert.isAbove(trend.changePct, 0);
    assert.equal(trend.source, "txline_odds_history");
  });

  it("builds deterministic 1h and 24h trend windows", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const now = Date.now();
    const oneHour = buildScoutProbabilityTrend(homeWin, [
      oddsPoint(now - 300_000, [48, 30, 22]),
      oddsPoint(now, [52, 28, 20]),
    ], 0.5, "last hour");
    const twentyFourHour = buildScoutProbabilityTrend(homeWin, [
      oddsPoint(now - 86_400_000, [42, 31, 27]),
      oddsPoint(now, [52, 28, 20]),
    ], 0.5, "last 24h");

    const windows = buildTrendWindows({ oneHour, twentyFourHour });
    assert.equal(windows["1h"].windowLabel, "last hour");
    assert.equal(windows["24h"].windowLabel, "last 24h");
    assert.isAbove(windows["24h"].changePct, windows["1h"].changePct);
  });

  it("keeps player-stat proof unsupported in audit data", () => {
    const playerTemplate = SCOUT_MARKET_TEMPLATES.find((template) => template.templateKey === "player_goal_spotlight");
    assert.exists(playerTemplate);
    assert.equal(playerTemplate?.enabled, false);
    assert.equal(playerTemplate?.playerCentric?.bettable, false);
  });

  it("marks single-stat team markets as proofable", () => {
    const markets = buildCanonicalScoutMarkets([fixture]);
    const singleStat = markets.find((market) => market.templateKey === "home_over_2_goals");
    assert.exists(singleStat);
    const audit = buildPoolAuditTrail({ ...singleStat!, ruleHash: "abc123" });
    assert.equal(audit.proofSupported, true);
    assert.equal(audit.proofTier, "proof_supported");
    assert.include(audit.proofHint || "", "fixtureId=18193785");
    assert.include(audit.proofHint || "", "statKey=1");
  });

  it("keeps two-stat match-result markets guarded until oracle support lands", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const audit = buildPoolAuditTrail({ ...homeWin, ruleHash: "abc123" });
    assert.equal(audit.proofSupported, false);
    assert.equal(audit.proofTier, "proof_guarded");
    assert.equal(proofTierLabel(audit.proofTier), "Challenge");
    assert.equal(audit.proofHint, undefined);
    assert.include(audit.disabledReason || "", "Challenge");
  });

  it("expires TTL cache records after their configured duration", () => {
    const storage = new MemoryStorage();
    writeTtlCache(storage, "quote", { ok: true }, 100, 1_000);
    assert.deepEqual(readTtlCache(storage, "quote", 1_050), { ok: true });
    assert.equal(readTtlCache(storage, "quote", 1_101), null);
  });

  it("merges live odds into market pulse direction", () => {
    const [homeWin] = buildCanonicalScoutMarkets([fixture]);
    const now = Date.now();
    const pulse = mergeLivePulse(homeWin, {
      pctA: 58,
      pctB: 42,
      previousPctA: 52,
      direction: "up",
      updatedAt: new Date(now).toISOString(),
    }, now);

    assert.equal(Math.round(pulse.probability * 100), 58);
    assert.equal(Math.round((pulse.previousProbability || 0) * 100), 52);
    assert.equal(pulse.direction, "up");
    assert.equal(pulse.status, "live");
  });

  it("resolves trend status states", () => {
    const now = Date.now();
    const freshTrend = {
      points: [{ ts: now - 1_000, probability: 0.5 }, { ts: now, probability: 0.54 }],
      changePct: 4,
      direction: "up" as const,
      windowLabel: "last hour",
      source: "txline_odds_history" as const,
      updatedAt: new Date(now).toISOString(),
    };

    assert.equal(buildTrendStatus(freshTrend, undefined, undefined, now), "fresh");
    assert.equal(buildTrendStatus({ ...freshTrend, points: [], source: "unavailable" }, undefined, undefined, now), "pending");
    assert.equal(buildTrendStatus(freshTrend, { stale: true } as never, undefined, now), "stale");
    assert.equal(buildTrendStatus(undefined, undefined, undefined, now), "unavailable");
  });

  it("groups home and away match-winner pools into one discovery item", () => {
    const markets = buildCanonicalScoutMarkets([fixture]);
    const items = groupMatchWinnerMarkets(markets);
    const matchWinner = items.find((item) => item.kind === "match_winner");

    assert.exists(matchWinner);
    if (matchWinner?.kind === "match_winner") {
      assert.equal(matchWinner.group.home?.templateKey, "home_win");
      assert.equal(matchWinner.group.away?.templateKey, "away_win");
    }
    assert.equal(items.filter((item) => item.kind === "match_winner").length, 1);
  });

  it("combines status filters with market readiness", () => {
    const markets = buildCanonicalScoutMarkets([fixture]);
    const [homeWin] = markets;
    const proofable = markets.find((market) => market.templateKey === "home_over_2_goals")!;

    assert.equal(matchesMarketStatus({ ...homeWin, phase: "live" }, "live"), true);
    assert.equal(matchesMarketStatus({ ...homeWin, supported: true, status: "active" }, "pool_ready"), false);
    assert.equal(matchesMarketStatus({ ...proofable, supported: true, status: "active" }, "pool_ready"), true);
    assert.equal(matchesMarketStatus({ ...proofable, auditTrail: { fixtureId: fixture.fixtureId, poolId: proofable.id, proofSupported: true, proofTier: "proof_supported", proofStatus: "available_after_resolution" } }, "proof_ready"), true);
  });

  it("dedupes repeated live alerts", () => {
    const alerts = dedupeLiveAlerts([
      { id: "1", kind: "match", title: "Goal", body: "Goal at 61'", createdAt: 1, fixtureId: 10 },
      { id: "2", kind: "match", title: "Goal", body: "Goal at 61'", createdAt: 2, fixtureId: 10 },
      { id: "3", kind: "match", title: "Goal", body: "Goal at 64'", createdAt: 3, fixtureId: 10 },
    ]);

    assert.equal(alerts.length, 2);
  });

  it("excludes finished fixtures outside the replay window", () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const recent = coldFixtureForHistory(9001, now - 3 * 24 * 60 * 60_000);
    const old = coldFixtureForHistory(9002, now - 20 * 24 * 60 * 60_000);
    const selected = selectHistoricalFixtures([old, recent], 10, now, historyConfig);

    assert.deepEqual(selected.map((item) => item.fixtureId), [9001]);
  });

  it("chooses snapshot for recently ended matches and historical for older replayable matches", () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const recent = historyWindowForFixture({ startTime: now - 3 * 60 * 60_000 }, now, historyConfig);
    const older = historyWindowForFixture({ startTime: now - 2 * 24 * 60 * 60_000 }, now, historyConfig);

    assert.equal(recent.source, "snapshot");
    assert.equal(older.source, "historical");
    assert.equal(older.expired, false);
  });

  it("marks old replay windows unavailable with user-safe reason", () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const old = historyWindowForFixture({ startTime: now - 30 * 24 * 60 * 60_000 }, now, historyConfig);

    assert.equal(old.expired, true);
    assert.equal(old.unavailableReason, "Replay data is no longer available for this match.");
  });

  it("builds historical replay checkpoints in chronological order", async () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const summary = selectHistoricalFixtures([coldFixtureForHistory(9001, now - 24 * 60 * 60_000)], 1, now, historyConfig)[0];
    const replay = await buildHistoricalReplay(9001, replayEvents(), summary, "historical", now + 7 * 24 * 60 * 60_000);

    assert.equal(replay.replayAvailable, true);
    assert.equal(replay.warm?.liveMoments.length, 2);
    assert.deepEqual(replay.checkpoints.map((checkpoint) => checkpoint.seq), [1, 3]);
    assert.equal(replay.checkpoints[0].label, "Goal: Alpha");
  });

  it("builds replay checkpoints directly from live moment arrays", () => {
    const checkpoints = buildReplayCheckpoints([
      { id: "late", fixtureId: 1, type: "corner", action: "corner", minute: 70, headline: "Corner", body: "Corner", shareText: "Corner", resolutionStatus: "team_only", raw: { seq: 20 } },
      { id: "early", fixtureId: 1, type: "goal", action: "goal", minute: 10, headline: "Goal", body: "Goal", shareText: "Goal", resolutionStatus: "name_resolved", raw: { seq: 2 } },
    ]);

    assert.deepEqual(checkpoints.map((checkpoint) => checkpoint.momentId), ["early", "late"]);
  });

  it("builds the opt-in GEIT live card fixture as a live match", () => {
    const cold = getGeitDemoColdFixture(20 * 60_000);

    assert.equal(cold.fixtureId, GEIT_DEMO_FIXTURE_ID);
    assert.equal(cold.phase, "live");
    assert.equal(cold.isLive, true);
    assert.equal(isGeitDemoFixtureId(cold.fixtureId), true);
  });

  it("builds GEIT live card moments only up to the current clock", () => {
    const warm = getGeitDemoWarmFixture(20 * 60_000);
    const visibleMinutes = warm.liveMoments.map((moment) => Number(moment.minute));

    assert.isAtLeast(warm.liveMoments.length, 1);
    assert.isTrue(visibleMinutes.every((minute) => minute <= 28));
    assert.include(warm.liveMoments.map((moment) => moment.type), "goal");
    assert.notInclude(warm.liveMoments.map((moment) => moment.type), "var");
  });

  it("builds GEIT live card odds snapshots and recent trend points", () => {
    const now = 72 * 60_000;
    const snapshot = getGeitDemoOddsSnapshot(now);
    const recent = getGeitDemoRecentOdds(now);

    assert.equal(snapshot.fixtureId, GEIT_DEMO_FIXTURE_ID);
    assert.isAtLeast(snapshot.markets.length, 1);
    assert.equal(snapshot.markets[0].superOddsType, "1X2_PARTICIPANT_RESULT");
    assert.equal(recent.length, 12);
    assert.isTrue(recent.every((market) => market.fixtureId === undefined));
  });

  it("selects focused replay highlights without losing the current playhead", () => {
    const moments = Array.from({ length: 12 }, (_, index) => ({
      id: `moment-${index}`,
      fixtureId: 1,
      type: index === 1 || index === 9 ? "goal" as const : index === 5 ? "yellow_card" as const : "corner" as const,
      action: "event",
      minute: index + 1,
      headline: `Moment ${index}`,
      body: `Moment ${index}`,
      shareText: `Moment ${index}`,
      resolutionStatus: "team_only" as const,
      raw: { seq: index + 1 },
    }));

    const selected = selectReplayDisplayMoments(moments, 7, "highlights", 5);

    assert.isAtMost(selected.length, 5);
    assert.include(selected.map((item) => item.index), 7);
    assert.deepEqual(selected.map((item) => item.index), selected.map((item) => item.index).slice().sort((a, b) => a - b));
  });

  it("selects replay moments around the playhead and keeps full mode complete", () => {
    const moments = Array.from({ length: 10 }, (_, index) => ({
      id: `moment-${index}`,
      fixtureId: 1,
      type: "corner" as const,
      action: "corner",
      minute: index + 1,
      headline: `Moment ${index}`,
      body: `Moment ${index}`,
      shareText: `Moment ${index}`,
      resolutionStatus: "team_only" as const,
      raw: { seq: index + 1 },
    }));

    const around = selectReplayDisplayMoments(moments, 5, "around_playhead", 5);
    const full = selectReplayDisplayMoments(moments, 5, "full", 5);

    assert.deepEqual(around.map((item) => item.index), [3, 4, 5, 6, 7]);
    assert.equal(full.length, 10);
  });

  it("normalizes raw TxLINE fixtures into DB-backed cold fixture shape", () => {
    const now = Date.UTC(2026, 6, 18, 12, 0, 0);
    const raw = {
      Ts: now,
      StartTime: now + 30 * 60_000,
      Competition: "World Cup",
      CompetitionId: 72,
      FixtureGroupId: 7,
      Participant1Id: 10,
      Participant1: "Home FC",
      Participant2Id: 20,
      Participant2: "Away FC",
      FixtureId: 12345,
      Participant1IsHome: true,
    };

    const cold = rawToColdFixture(raw, now);
    assert.equal(cold.fixtureId, 12345);
    assert.equal(cold.phase, "upcoming");
    assert.equal(cold.home.name, "Home FC");
    assert.equal(cold.away.name, "Away FC");
    assert.equal(cold.minutesUntilKickoff, 30);
  });

  it("uses weekday kickoff labels only for matches inside the next week", () => {
    const now = Date.UTC(2026, 6, 19, 12, 0, 0);
    const soon = formatMatchKickoffLabel({
      kickoffIso: new Date(now + 2 * 24 * 60 * 60_000).toISOString(),
      phase: "upcoming",
      minutesUntilKickoff: 2 * 24 * 60,
    }, now);
    const later = formatMatchKickoffLabel({
      kickoffIso: new Date(Date.UTC(2026, 10, 17, 20, 0, 0)).toISOString(),
      phase: "upcoming",
      minutesUntilKickoff: 120 * 24 * 60,
    }, now);

    assert.match(soon, /^[A-Z][a-z]{2}/);
    assert.include(later, "Nov");
    assert.notInclude(later, "Tue");
  });

  it("builds rolling TxLINE fixture discovery windows for past and future matches", () => {
    const now = Date.UTC(2026, 6, 19, 12, 0, 0);
    const todayEpochDay = Math.floor(now / (24 * 60 * 60 * 1000));
    const days = buildFixtureStartEpochDays(14, 30, now);

    assert.include(days, todayEpochDay - 14);
    assert.include(days, todayEpochDay);
    assert.isAtLeast(days[days.length - 1], todayEpochDay + 16);
  });

  it("builds live moments from generic TxLINE amend payloads", async () => {
    const warm = await buildWarmFixtureFromEvents(9001, [
      txlineEvent({ Seq: 1, Id: 1, Action: "action_amend", Data: { Action: "free_kick", New: { Participant: 1 } }, StatusId: 4 }),
      txlineEvent({ Seq: 2, Id: 2, Action: "throw_in", Data: { Participant: 2 }, StatusId: 4 }),
      txlineEvent({ Seq: 3, Id: 3, Action: "goal_kick", Data: { Participant: 1 }, StatusId: 4 }),
      txlineEvent({ Seq: 4, Id: 4, Action: "offside", Data: { Participant: 2 }, StatusId: 4 }),
      txlineEvent({ Seq: 5, Id: 5, Action: "safe_possession", Participant: 1, StatusId: 4 }),
    ], { enrichFromCold: false });

    assert.sameMembers(warm.liveMoments.map((moment) => moment.type), ["free_kick", "throw_in", "goal_kick", "offside", "safe_possession"]);
    assert.equal(warm.statusId, 4);
    assert.equal(warm.liveMoments.find((moment) => moment.type === "free_kick")?.raw?.sourceAction, "action_amend");
  });

  it("builds live moments from soccer-specific TxLINE fields", async () => {
    const warm = await buildWarmFixtureFromEvents(9001, [
      txlineEvent({
        Seq: 1,
        Id: 1,
        Action: "goal",
        StatusSoccerId: "H2",
        ScoreSoccer: {
          Participant1: { Total: { Goals: 2 }, H1: { Goals: 1 }, H2: { Goals: 1 } },
          Participant2: { Total: { Goals: 1 }, H1: { Goals: 1 }, H2: { Goals: 0 } },
        },
        DataSoccer: { Participant: 1, PlayerId: 11 },
      }),
    ], { enrichFromCold: false });

    assert.equal(warm.statusCode, "H2");
    assert.equal(warm.score.homeTotal, 2);
    assert.equal(warm.score.awayTotal, 1);
    assert.equal(warm.liveMoments[0].type, "goal");
  });

  it("exposes inferred lineup shape from position ids only", () => {
    const lineup = [
      { playerId: 1, positionCode: "GK", isStarting: true, isCaptain: false, name: "Keeper" },
      ...Array.from({ length: 4 }, (_, index) => ({ playerId: 10 + index, positionCode: "B", isStarting: true, isCaptain: false, name: `Back ${index}` })),
      ...Array.from({ length: 3 }, (_, index) => ({ playerId: 20 + index, positionCode: "M", isStarting: true, isCaptain: false, name: `Mid ${index}` })),
      ...Array.from({ length: 3 }, (_, index) => ({ playerId: 30 + index, positionCode: "F", isStarting: true, isCaptain: false, name: `Forward ${index}` })),
    ];
    const shape = buildLineupShape(lineup, [], { home: "4-3-3", away: null });

    assert.equal(shape.source, "position_id_inferred");
    assert.equal(shape.home, "4-3-3");
    assert.include(shape.note, "inferred");
  });

  it("builds halftime summary from verified stats only", async () => {
    const warm = await buildWarmFixtureFromEvents(fixture.fixtureId, [
      txlineEvent({
        FixtureId: fixture.fixtureId,
        Seq: 1,
        Id: 1,
        Action: "halftime_finalised",
        Score: {
          Participant1: { H1: { Goals: 1, Corners: 3 }, HT: { Goals: 1, Corners: 3 }, Total: { Goals: 1, Corners: 3 } },
          Participant2: { H1: { Goals: 0, YellowCards: 1, Corners: 1 }, HT: { Goals: 0, YellowCards: 1, Corners: 1 }, Total: { Goals: 0, YellowCards: 1, Corners: 1 } },
        },
        Stats: { 1001: 1, 1002: 0, 1007: 3, 1008: 1, 1004: 1 },
      }),
    ], { enrichFromCold: false });
    const summary = buildHalftimeSummary(warm);

    assert.equal(summary.available, true);
    assert.equal(summary.source, "verified_stats");
    assert.equal(summary.scoreLabel, "1-0");
    assert.include(summary.headline, "corners 3-1");
  });

  it("builds flow cards for verified football moments", async () => {
    const warm = await buildWarmFixtureFromEvents(fixture.fixtureId, [
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 1, Id: 1, Action: "goal", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 2, Id: 2, Action: "shot", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 3, Id: 3, Action: "corner", Data: { Participant: 2 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 4, Id: 4, Action: "yellow_card", Data: { Participant: 2 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 5, Id: 5, Action: "substitution", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 6, Id: 6, Action: "injury", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 7, Id: 7, Action: "var", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 8, Id: 8, Action: "danger_possession", Data: { Participant: 1 } }),
    ], { enrichFromCold: false });
    const flow = buildMatchFlowCard(warm);

    assert.includeMembers(flow.items.map((item) => item.type), ["goals", "shots", "corners", "cards", "pressure_runs", "substitutions", "injuries", "var"]);
  });

  it("marks haptics eligible only after opt-in for favorite team moments", async () => {
    const warm = await buildWarmFixtureFromEvents(fixture.fixtureId, [
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 1, Id: 1, Action: "goal", Participant1: "Argentina", Participant2: "France", Data: { Participant: 1 } }),
      txlineEvent({ FixtureId: fixture.fixtureId, Seq: 2, Id: 2, Action: "connected", Data: {} }),
    ], { enrichFromCold: false });
    const goal = warm.liveMoments.find((moment) => moment.type === "goal");

    assert.exists(goal);
    assert.equal(isHapticEligible(goal!, [{ id: "arg", name: "Argentina", savedAt: Date.now() }], { enabled: false, favoriteGoal: true, favoriteRedCard: false }), false);
    assert.equal(isHapticEligible(goal!, [{ id: "arg", name: "Argentina", savedAt: Date.now() }], { enabled: true, favoriteGoal: true, favoriteRedCard: false }), true);
  });

  it("locks SCOUT pools after configured live moments", async () => {
    const [homeWin, , homeGoals, homeCorners] = buildCanonicalScoutMarkets([{ ...fixture, phase: "live" }]);
    const goalWarm = await buildWarmFixtureFromEvents(fixture.fixtureId, [txlineEvent({ FixtureId: fixture.fixtureId, Seq: 1, Id: 1, Action: "goal", Data: { Participant: 1 } })], { enrichFromCold: false });
    const cornerWarm = await buildWarmFixtureFromEvents(fixture.fixtureId, [txlineEvent({ FixtureId: fixture.fixtureId, Seq: 2, Id: 2, Action: "corner", Data: { Participant: 1 } })], { enrichFromCold: false });

    assert.equal(resolveMarketAvailability(homeWin, goalWarm).bettable, false);
    assert.equal(resolveMarketAvailability(homeWin, goalWarm).label, "Challenge");
    assert.equal(resolveMarketAvailability(homeGoals, goalWarm).label, "Locked after first goal");
    assert.equal(resolveMarketAvailability(homeCorners, cornerWarm).label, "Locked after first corner");
    assert.equal(resolveMarketAvailability(homeCorners, goalWarm).bettable, true);
  });
});

function oddsPoint(ts: number, stablePrices: number[]): OddsMarket {
  return {
    superOddsType: "1X2_PARTICIPANT_RESULT",
    marketPeriod: null,
    marketParameters: null,
    inRunning: false,
    priceNames: ["part1", "draw", "part2"],
    prices: [2000, 3000, 5000],
    stablePrices,
    ts,
  };
}

function coldFixtureForHistory(fixtureId: number, endedAt: number) {
  return {
    fixtureId,
    fixtureGroupId: 10,
    competitionId: 72,
    competition: "World Cup",
    startTime: endedAt - 120 * 60_000,
    kickoffIso: new Date(endedAt - 120 * 60_000).toISOString(),
    home: { id: 1, name: "Alpha" },
    away: { id: 2, name: "Beta" },
    phase: "finished" as const,
    isLive: false,
    minutesUntilKickoff: -120,
  };
}

function replayEvents(): RawScoreEvent[] {
  const base = {
    FixtureId: 9001,
    FixtureGroupId: 10,
    CompetitionId: 72,
    Competition: "World Cup",
    Participant1Id: 1,
    Participant2Id: 2,
    Participant1: "Alpha",
    Participant2: "Beta",
    Participant1IsHome: true,
    Confirmed: true,
    Ts: Date.now(),
    CoverageType: "live",
    CoverageSecondaryData: true,
    ScoreSoccer: {
      Participant1: { Total: { Goals: 1 }, H1: { Goals: 1 }, H2: { Goals: 0 } },
      Participant2: { Total: { Goals: 0 }, H1: { Goals: 0 }, H2: { Goals: 0 } },
    },
  } as Partial<RawScoreEvent>;
  return [
    { ...base, Seq: 3, Id: 3, Action: "yellow_card", Clock: { Running: true, Seconds: 1800 }, DataSoccer: { Participant: 2 } } as RawScoreEvent,
    { ...base, Seq: 1, Id: 1, Action: "goal", Clock: { Running: true, Seconds: 600 }, DataSoccer: { Participant: 1, PlayerId: 11 } } as RawScoreEvent,
    {
      ...base,
      Seq: 2,
      Id: 2,
      Action: "lineups",
      Lineups: [{ preferredName: "Alpha", lineups: [{ playerId: 11, participant: 1, isStarting: true }] }],
    } as RawScoreEvent,
  ];
}

function txlineEvent(overrides: Partial<RawScoreEvent>): RawScoreEvent {
  return {
    FixtureId: 9001,
    GameState: "scheduled",
    StartTime: Date.UTC(2026, 6, 18, 20, 0, 0),
    IsTeam: true,
    FixtureGroupId: 10,
    CompetitionId: 72,
    CountryId: 466,
    SportId: 1,
    Participant1IsHome: true,
    Participant1Id: 1,
    Participant2Id: 2,
    Action: "comment",
    Id: 1,
    Ts: Date.now(),
    ConnectionId: 1,
    Seq: 1,
    Confirmed: true,
    Clock: { Running: true, Seconds: 3600 },
    Score: {
      Participant1: { Total: { Goals: 0 }, H1: { Goals: 0 }, H2: { Goals: 0 } },
      Participant2: { Total: { Goals: 0 }, H1: { Goals: 0 }, H2: { Goals: 0 } },
    },
    ...overrides,
  } as RawScoreEvent;
}

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length() { return this.values.size; }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  key(index: number): string | null { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string): void { this.values.delete(key); }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}
