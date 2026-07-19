/**
 * explore-txline-deep.js
 *
 * Deep-dive into confirmed working TxLINE endpoints using WC fixtures.
 * Saves complete response samples to txline-api-discovery.json.
 *
 * Run: node scripts/explore-txline-deep.js
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

const ORIGIN = txlineOrigin();
const OUTPUT_FILE = path.resolve(__dirname, "../txline-api-discovery-deep.json");

// WC fixtures that have scores (from previous run)
const WC_FIXTURE_IDS = [18192996, 18193785, 18198205, 18202701, 18202783, 18209181, 18213979];

async function getAuth() {
  return getTxlineAuth(axios, ORIGIN);
}

async function collectSSESample(headers, durationMs = 10000) {
  console.log(`  Listening to SSE stream for ${durationMs / 1000}s...`);
  return new Promise((resolve) => {
    const events = [];
    const req = require("http");
    const https = require("https");
    const url = new URL(`${ORIGIN}/api/scores/stream`);
    const lib = url.protocol === "https:" ? https : req;

    const request = lib.get(
      { hostname: url.hostname, path: url.pathname, headers: { ...headers, Accept: "text/event-stream" } },
      (res) => {
        console.log(`  SSE status: ${res.statusCode}, Content-Type: ${res.headers["content-type"]}`);
        let buffer = "";
        res.on("data", (chunk) => {
          buffer += chunk.toString();
          const lines = buffer.split("\n");
          buffer = lines.pop();
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith("data:")) {
              const raw = trimmed.slice(5).trim();
              if (raw && raw !== "ping") {
                try {
                  const parsed = JSON.parse(raw);
                  events.push(parsed);
                  if (events.length <= 3) {
                    console.log(`  SSE event #${events.length}: keys=${Object.keys(parsed).join(", ")}`);
                    console.log(`    ${JSON.stringify(parsed).slice(0, 250)}`);
                  }
                } catch {
                  if (events.length < 5) console.log(`  SSE raw (non-JSON): ${raw.slice(0, 100)}`);
                }
              }
            }
          }
        });
        res.on("error", (e) => {
          console.log("  SSE stream error:", e.message);
          resolve({ events, error: e.message });
        });
      }
    );

    setTimeout(() => {
      request.destroy();
      console.log(`  SSE stream closed. Collected ${events.length} events.`);
      resolve({ events });
    }, durationMs);

    request.on("error", (e) => {
      console.log("  SSE request error:", e.message);
      resolve({ events, error: e.message });
    });
  });
}

async function main() {
  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log("║       TxLINE Deep Exploration — Working Endpoints    ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const { headers, apiToken, activeTxSig } = await getAuth();
  console.log(`✓ Auth obtained (${apiToken ? "api-token" : "guest-only"})\n`);
  if (!apiToken && activeTxSig) console.log("  TXLINE_ACTIVE_TX_SIG is set, but no cached API token is present.\n");

  const results = {
    exploredAt: new Date().toISOString(),
    origin: ORIGIN,
    confirmedEndpoints: ["GET /api/fixtures/snapshot", "GET /api/scores/snapshot/:fixtureId", "GET /api/scores/stream (SSE)"],
    fixturesSnapshot: {},
    scoresSnapshots: {},
    sseStream: {},
    dataSchemas: {},
  };

  // ─── 1. Full Fixtures Snapshot ────────────────────────────────────────────
  console.log("━━━ [1] Full Fixtures Snapshot ━━━━━━━━━━━━━━━━━━━━━━━━━━");
  const fxRes = await axios.get(`${ORIGIN}/api/fixtures/snapshot`, { headers });
  const fixtures = fxRes.data;
  results.fixturesSnapshot = {
    count: fixtures.length,
    all: fixtures,
    schema: Object.fromEntries(Object.entries(fixtures[0]).map(([k, v]) => [k, typeof v])),
  };
  console.log(`  ✓ ${fixtures.length} fixtures`);
  console.log("  Schema:", JSON.stringify(results.fixturesSnapshot.schema, null, 2));

  // ─── 2. Scores Snapshot for all WC fixtures ───────────────────────────────
  console.log("\n━━━ [2] Scores Snapshots for all WC Fixtures ━━━━━━━━━━━━");
  for (const fid of WC_FIXTURE_IDS) {
    try {
      const res = await axios.get(`${ORIGIN}/api/scores/snapshot/${fid}`, { headers, timeout: 10000 });
      const data = res.data;
      const count = Array.isArray(data) ? data.length : 0;
      console.log(`  fixture ${fid}: ${count} score events`);
      if (count > 0) {
        const first = data[0];
        const last = data[data.length - 1];
        const schema = Object.fromEntries(Object.entries(first).map(([k, v]) => [k, typeof v]));
        console.log("    Schema:", JSON.stringify(schema));
        console.log("    First event:", JSON.stringify(first).slice(0, 300));
        console.log("    Last event:", JSON.stringify(last).slice(0, 300));
        results.scoresSnapshots[fid] = {
          count,
          schema,
          first,
          last,
          // Save the full history if < 100 events, else just first 5 and last 5
          sample: count <= 100 ? data : [...data.slice(0, 5), ...data.slice(-5)],
        };
        // Set global schema if not set
        if (!results.dataSchemas.scoreEvent) results.dataSchemas.scoreEvent = schema;
        if (!results.dataSchemas.scoreEventFull) results.dataSchemas.scoreEventFull = first;
      } else {
        results.scoresSnapshots[fid] = { count: 0, raw: data };
        console.log("    Raw:", JSON.stringify(data).slice(0, 200));
      }
    } catch (e) {
      console.log(`  fixture ${fid}: ERROR ${e.response?.status ?? e.message}`);
      results.scoresSnapshots[fid] = { error: e.response?.status ?? e.message };
    }
  }

  // ─── 3. SSE Stream Sample ─────────────────────────────────────────────────
  console.log("\n━━━ [3] SSE Stream — 12 second sample ━━━━━━━━━━━━━━━━━━");
  const sseResult = await collectSSESample(headers, 12000);
  results.sseStream = {
    eventCount: sseResult.events.length,
    schema: sseResult.events[0] ? Object.fromEntries(Object.entries(sseResult.events[0]).map(([k, v]) => [k, typeof v])) : {},
    sampleEvents: sseResult.events.slice(0, 10),
    error: sseResult.error,
  };

  if (sseResult.events.length > 0) {
    results.dataSchemas.sseEvent = results.sseStream.schema;
    results.dataSchemas.sseEventFull = sseResult.events[0];
  }

  // ─── 4. Schema comparison ─────────────────────────────────────────────────
  console.log("\n━━━ [4] Schema Analysis ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("  Fixture schema:", JSON.stringify(results.fixturesSnapshot.schema));
  if (results.dataSchemas.scoreEvent) {
    console.log("  Score event schema:", JSON.stringify(results.dataSchemas.scoreEvent));
    console.log("  Sample score event:", JSON.stringify(results.dataSchemas.scoreEventFull).slice(0, 400));
  }
  if (results.dataSchemas.sseEvent) {
    console.log("  SSE event schema:", JSON.stringify(results.dataSchemas.sseEvent));
  }

  // ─── Save ─────────────────────────────────────────────────────────────────
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(results, null, 2));
  console.log(`\n✅ Deep discovery saved to: ${OUTPUT_FILE}`);
  console.log(`   File size: ${(fs.statSync(OUTPUT_FILE).size / 1024).toFixed(1)} KB\n`);
}

main().catch((e) => {
  console.error("\n❌ Deep explorer failed:", e.message);
  process.exit(1);
});
