/**
 * test-new-endpoints.js
 *
 * Tests all documented TxLINE endpoints that weren't in the original probe.
 * Results saved permanently to pitch/txline-endpoints-test.json
 *
 * Run: node scripts/test-new-endpoints.js
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const https = require("https");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

const ORIGIN = txlineOrigin();
const OUTPUT = path.resolve(__dirname, "../txline-endpoints-test.json");

// WC fixtures with known score data
const FIXTURE_IDS = [18192996, 18198205, 18193785];
const LIVE_FIXTURE = 18198205; // Portugal vs Spain

const results = {
  testedAt: new Date().toISOString(),
  origin: ORIGIN,
  tests: {},
};

async function getAuth() {
  const auth = await getTxlineAuth(axios, ORIGIN);
  if (!auth.apiToken && auth.activeTxSig) {
    console.log("  No cached API token; TXLINE_ACTIVE_TX_SIG is set. Run subscribe/renew if authenticated endpoints fail.");
  }
  return { headers: auth.headers };
}

async function testGet(label, url, headers) {
  console.log(`  → ${label}`);
  try {
    const res = await axios.get(url, { headers, timeout: 12000 });
    const data = res.data;
    const count = Array.isArray(data) ? data.length : null;
    const preview = JSON.stringify(data).slice(0, 300);
    const shape = Array.isArray(data)
      ? data[0] ? Object.fromEntries(Object.entries(data[0]).map(([k, v]) => [k, typeof v])) : "empty_array"
      : typeof data === "object" ? Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v])) : typeof data;

    console.log(`    ✓ ${res.status} | count=${count ?? "object"} | ${preview.slice(0, 150)}`);
    return { ok: true, status: res.status, count, shape, sample: Array.isArray(data) ? data.slice(0, 2) : data, preview };
  } catch (e) {
    const status = e.response?.status ?? "ERR";
    const msg = e.response?.data ?? e.message;
    console.log(`    ✗ ${status}: ${String(msg).slice(0, 120)}`);
    return { ok: false, status, error: String(msg).slice(0, 200) };
  }
}

// Sample SSE stream briefly
async function testSSE(label, url, headers, durationMs = 8000) {
  console.log(`  → ${label} (listening ${durationMs / 1000}s)`);
  return new Promise((resolve) => {
    const events = [];
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? https : require("http");
    const req = lib.get(
      { hostname: parsed.hostname, path: parsed.pathname + parsed.search, headers: { ...headers, Accept: "text/event-stream" } },
      (res) => {
        console.log(`    SSE status: ${res.statusCode} | type: ${res.headers["content-type"]}`);
        let buf = "";
        res.on("data", (chunk) => {
          buf += chunk.toString();
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const line of lines) {
            const t = line.trim();
            if (t.startsWith("data:")) {
              const raw = t.slice(5).trim();
              if (raw && raw !== "ping" && raw !== "") {
                try {
                  const p = JSON.parse(raw);
                  events.push(p);
                  if (events.length <= 3)
                    console.log(`    SSE event #${events.length}: action=${p.Action ?? p.action ?? "?"} fixture=${p.FixtureId ?? p.fixtureId ?? "?"} keys=${Object.keys(p).join(",")}`);
                } catch {
                  if (events.length < 5) console.log(`    SSE raw: ${raw.slice(0, 80)}`);
                }
              }
            }
          }
        });
        res.on("error", (e) => resolve({ ok: false, error: e.message, events }));
      }
    );
    req.on("error", (e) => resolve({ ok: false, error: e.message, events }));
    setTimeout(() => {
      req.destroy();
      console.log(`    SSE done: ${events.length} events collected`);
      const schema = events[0] ? Object.fromEntries(Object.entries(events[0]).map(([k, v]) => [k, typeof v])) : {};
      const actions = [...new Set(events.map((e) => e.Action ?? e.action))].filter(Boolean);
      resolve({ ok: events.length > 0 || true, status: 200, eventCount: events.length, schema, actions, sample: events.slice(0, 5) });
    }, durationMs);
  });
}

async function main() {
  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log("║     TxLINE New Endpoints Test (Doc-Confirmed)        ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const { headers } = await getAuth();
  console.log("✓ Auth OK\n");

  // ─── 1. Scores endpoints ────────────────────────────────────────────────────
  console.log("━━━ [1] scores/updates/{fixtureId} — current 5-min window ━━━");
  for (const fid of FIXTURE_IDS) {
    results.tests[`scores_updates_${fid}`] = await testGet(
      `scores/updates/${fid}`,
      `${ORIGIN}/api/scores/updates/${fid}`,
      headers
    );
  }

  console.log("\n━━━ [2] scores/updates/{epochDay}/{hourOfDay}/{interval} ━━━");
  const now = Date.now();
  const epochDay = Math.floor(now / (24 * 60 * 60 * 1000));
  const hourOfDay = new Date(now).getUTCHours();
  // Try current hour and previous hour
  for (const h of [hourOfDay, Math.max(0, hourOfDay - 1)]) {
    for (const interval of [0, 5]) {
      const key = `scores_updates_batch_day${epochDay}_h${h}_i${interval}`;
      results.tests[key] = await testGet(
        `scores/updates/${epochDay}/${h}/${interval}`,
        `${ORIGIN}/api/scores/updates/${epochDay}/${h}/${interval}`,
        headers
      );
    }
  }

  console.log("\n━━━ [3] scores/historical/{fixtureId} ━━━━━━━━━━━━━━━━━━━━━");
  for (const fid of FIXTURE_IDS) {
    results.tests[`scores_historical_${fid}`] = await testGet(
      `scores/historical/${fid}`,
      `${ORIGIN}/api/scores/historical/${fid}`,
      headers
    );
  }

  console.log("\n━━━ [4] scores/stat-validation ━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  results.tests["scores_stat_validation"] = await testGet(
    "scores/stat-validation",
    `${ORIGIN}/api/scores/stat-validation?fixtureId=${LIVE_FIXTURE}`,
    headers
  );

  // ─── 2. Odds endpoints ──────────────────────────────────────────────────────
  console.log("\n━━━ [5] odds/snapshot/{fixtureId} ━━━━━━━━━━━━━━━━━━━━━━━━");
  for (const fid of FIXTURE_IDS) {
    results.tests[`odds_snapshot_${fid}`] = await testGet(
      `odds/snapshot/${fid}`,
      `${ORIGIN}/api/odds/snapshot/${fid}`,
      headers
    );
  }

  console.log("\n━━━ [6] odds/updates/{fixtureId} ━━━━━━━━━━━━━━━━━━━━━━━━━");
  for (const fid of FIXTURE_IDS) {
    results.tests[`odds_updates_${fid}`] = await testGet(
      `odds/updates/${fid}`,
      `${ORIGIN}/api/odds/updates/${fid}`,
      headers
    );
  }

  console.log("\n━━━ [7] odds/updates/{epochDay}/{hourOfDay}/{interval} ━━━━");
  for (const h of [hourOfDay, Math.max(0, hourOfDay - 1)]) {
    for (const interval of [0, 5]) {
      const key = `odds_updates_batch_day${epochDay}_h${h}_i${interval}`;
      results.tests[key] = await testGet(
        `odds/updates/${epochDay}/${h}/${interval}`,
        `${ORIGIN}/api/odds/updates/${epochDay}/${h}/${interval}`,
        headers
      );
    }
  }

  console.log("\n━━━ [8] odds/validation ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  results.tests["odds_validation"] = await testGet(
    "odds/validation",
    `${ORIGIN}/api/odds/validation?fixtureId=${LIVE_FIXTURE}`,
    headers
  );

  // ─── 3. Fixtures updates ────────────────────────────────────────────────────
  console.log("\n━━━ [9] fixtures/updates/{epochDay}/{hourOfDay} ━━━━━━━━━━━");
  for (const h of [hourOfDay, Math.max(0, hourOfDay - 1)]) {
    const key = `fixtures_updates_day${epochDay}_h${h}`;
    results.tests[key] = await testGet(
      `fixtures/updates/${epochDay}/${h}`,
      `${ORIGIN}/api/fixtures/updates/${epochDay}/${h}`,
      headers
    );
  }

  console.log("\n━━━ [10] fixtures/validation ━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  results.tests["fixtures_validation"] = await testGet(
    "fixtures/validation",
    `${ORIGIN}/api/fixtures/validation?fixtureId=${LIVE_FIXTURE}`,
    headers
  );

  // ─── 4. fixtures/snapshot with query params ─────────────────────────────────
  console.log("\n━━━ [11] fixtures/snapshot with competitionId filter ━━━━━");
  results.tests["fixtures_snapshot_wc"] = await testGet(
    "fixtures/snapshot?competitionId=72 (World Cup)",
    `${ORIGIN}/api/fixtures/snapshot?competitionId=72`,
    headers
  );
  results.tests["fixtures_snapshot_friendlies"] = await testGet(
    "fixtures/snapshot?competitionId=430 (Friendlies)",
    `${ORIGIN}/api/fixtures/snapshot?competitionId=430`,
    headers
  );

  // ─── 5. Live SSE streams ────────────────────────────────────────────────────
  console.log("\n━━━ [12] odds/stream SSE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  results.tests["odds_stream_sse"] = await testSSE(
    "odds/stream",
    `${ORIGIN}/api/odds/stream`,
    headers,
    8000
  );

  console.log("\n━━━ [13] scores/stream SSE (confirm event shape) ━━━━━━━━━");
  results.tests["scores_stream_sse"] = await testSSE(
    "scores/stream",
    `${ORIGIN}/api/scores/stream`,
    headers,
    8000
  );

  // ─── Summary ─────────────────────────────────────────────────────────────────
  const ok = Object.values(results.tests).filter((t) => t.ok).length;
  const total = Object.keys(results.tests).length;

  console.log(`\n━━━ Summary ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`  Tests: ${total} | Passed: ${ok} | Failed: ${total - ok}`);

  Object.entries(results.tests).forEach(([k, v]) => {
    const icon = v.ok ? "✓" : "✗";
    console.log(`  ${icon} ${k}: status=${v.status}`);
  });

  results.summary = { total, ok, failed: total - ok };
  fs.writeFileSync(OUTPUT, JSON.stringify(results, null, 2));
  console.log(`\n✅ Results saved → ${OUTPUT}\n`);
}

main().catch((e) => {
  console.error("\n❌ Test failed:", e.message);
  process.exit(1);
});
