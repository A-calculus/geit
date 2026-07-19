/**
 * explore-txline-full.js
 *
 * One-time comprehensive TxLINE API explorer.
 * Discovers all endpoints, response shapes, and data schemas.
 * Results saved to pitch/txline-api-discovery.json permanently.
 *
 * Run: node scripts/explore-txline-full.js
 */

const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

const ORIGIN = txlineOrigin();
const OUTPUT_FILE = path.resolve(__dirname, "../txline-api-discovery-full.json");

async function getAuth() {
  return getTxlineAuth(axios, ORIGIN);
}

async function safeGet(url, headers, label) {
  try {
    console.log(`  → GET ${label}...`);
    const res = await axios.get(url, { headers, timeout: 15000 });
    return { ok: true, status: res.status, data: res.data };
  } catch (e) {
    const status = e.response?.status ?? "ERR";
    const msg = e.response?.data ?? e.message;
    console.log(`    ✗ ${status}: ${typeof msg === "string" ? msg.slice(0, 120) : JSON.stringify(msg).slice(0, 120)}`);
    return { ok: false, status, error: msg };
  }
}

async function safePost(url, headers, body, label) {
  try {
    console.log(`  → POST ${label}...`);
    const res = await axios.post(url, body, { headers, timeout: 15000 });
    return { ok: true, status: res.status, data: res.data };
  } catch (e) {
    const status = e.response?.status ?? "ERR";
    const msg = e.response?.data ?? e.message;
    console.log(`    ✗ ${status}: ${typeof msg === "string" ? msg.slice(0, 120) : JSON.stringify(msg).slice(0, 120)}`);
    return { ok: false, status, error: msg };
  }
}

async function main() {
  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log("║         TxLINE API Full Discovery Explorer           ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const { jwt, apiToken, headers } = await getAuth();
  console.log(`✓ Auth: JWT obtained, ${apiToken ? `API Token: ${apiToken.slice(0, 15)}...` : "guest-only mode"}\n`);

  const discovery = {
    exploredAt: new Date().toISOString(),
    origin: ORIGIN,
    auth: {
      jwtPrefix: jwt.slice(0, 20) + "...",
      apiTokenPrefix: apiToken ? apiToken.slice(0, 15) + "..." : null,
    },
    endpoints: {},
    fixtureIds: [],
    dataShapes: {},
  };

  // ─── 1. Fixtures Snapshot ─────────────────────────────────────────────────
  console.log("━━━ [1] Fixtures Snapshot ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  const fixturesRes = await safeGet(`${ORIGIN}/api/fixtures/snapshot`, headers, "/api/fixtures/snapshot");
  discovery.endpoints["GET /api/fixtures/snapshot"] = fixturesRes;

  let fixtures = [];
  if (fixturesRes.ok && Array.isArray(fixturesRes.data)) {
    fixtures = fixturesRes.data;
    discovery.fixtureIds = fixtures.map((f) => f.FixtureId);
    console.log(`  ✓ Returned ${fixtures.length} fixtures`);
    console.log("  First fixture keys:", Object.keys(fixtures[0] || {}).join(", "));
    discovery.dataShapes["fixture"] = fixtures[0] ? sampleShape(fixtures[0]) : {};
    console.log("  All fixtures:");
    fixtures.forEach((f, i) => {
      const start = f.StartTime ? new Date(f.StartTime).toISOString() : "unknown";
      console.log(`    [${i}] ID:${f.FixtureId} ${f.Participant1} vs ${f.Participant2} (${f.Competition}) @ ${start}`);
    });
  }

  // ─── 2. Individual Fixture Details ───────────────────────────────────────
  const testFixtureIds = fixtures.length > 0 ? fixtures.slice(0, 3).map((f) => f.FixtureId) : [18198205, 18192996, 18202701];

  console.log("\n━━━ [2] Fixture Details (per fixture) ━━━━━━━━━━━━━━━━━━━");
  for (const fid of testFixtureIds) {
    const r = await safeGet(`${ORIGIN}/api/fixtures/${fid}`, headers, `/api/fixtures/${fid}`);
    discovery.endpoints[`GET /api/fixtures/:id (${fid})`] = r;
    if (r.ok) {
      console.log(`  ✓ fixture/${fid} keys:`, Object.keys(r.data || {}).join(", "));
      if (!discovery.dataShapes["fixtureDetail"]) discovery.dataShapes["fixtureDetail"] = sampleShape(r.data);
    }
  }

  // ─── 3. Scores Snapshot (per fixture) ────────────────────────────────────
  console.log("\n━━━ [3] Scores Snapshot (per fixture) ━━━━━━━━━━━━━━━━━━━");
  for (const fid of testFixtureIds) {
    const r = await safeGet(`${ORIGIN}/api/scores/snapshot/${fid}`, headers, `/api/scores/snapshot/${fid}`);
    discovery.endpoints[`GET /api/scores/snapshot/:id (${fid})`] = r;
    if (r.ok && Array.isArray(r.data) && r.data.length > 0) {
      const last = r.data[r.data.length - 1];
      console.log(`  ✓ scores/${fid}: ${r.data.length} events, last keys:`, Object.keys(last).join(", "));
      if (!discovery.dataShapes["scoreEvent"]) discovery.dataShapes["scoreEvent"] = sampleShape(last);
      if (!discovery.dataShapes["scoreEventFirst"]) discovery.dataShapes["scoreEventFirst"] = sampleShape(r.data[0]);
    }
  }

  // ─── 4. Fixture Events / Match Events ────────────────────────────────────
  console.log("\n━━━ [4] Fixture Match Events ━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  const eventEndpoints = [
    "/api/fixtures/:id/events",
    "/api/fixtures/:id/stats",
    "/api/fixtures/:id/lineups",
    "/api/fixtures/:id/odds",
    "/api/fixtures/:id/timeline",
    "/api/fixtures/:id/details",
    "/api/fixtures/:id/formations",
    "/api/fixtures/:id/players",
    "/api/fixtures/:id/referees",
  ];

  for (const fid of testFixtureIds.slice(0, 2)) {
    for (const template of eventEndpoints) {
      const ep = template.replace(":id", fid);
      const r = await safeGet(`${ORIGIN}${ep}`, headers, ep);
      const key = template.replace(":id", "(fixture)");
      if (!discovery.endpoints[`GET ${key}`]) discovery.endpoints[`GET ${key}`] = r;
      if (r.ok) {
        const shape = Array.isArray(r.data) ? (r.data[0] ? sampleShape(r.data[0]) : []) : sampleShape(r.data);
        if (!discovery.dataShapes[key]) discovery.dataShapes[key] = shape;
        console.log(`  ✓ ${ep}: ${JSON.stringify(r.data).slice(0, 120)}`);
      }
    }
  }

  // ─── 5. General / Top-level Endpoints ────────────────────────────────────
  console.log("\n━━━ [5] General Endpoints ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  const generalEndpoints = [
    "/api/competitions",
    "/api/competitions/snapshot",
    "/api/teams",
    "/api/players",
    "/api/players/snapshot",
    "/api/standings",
    "/api/markets",
    "/api/markets/snapshot",
    "/api/odds/snapshot",
    "/api/stable-price/snapshot",
  ];

  for (const ep of generalEndpoints) {
    const r = await safeGet(`${ORIGIN}${ep}`, headers, ep);
    discovery.endpoints[`GET ${ep}`] = r;
    if (r.ok) {
      const preview = JSON.stringify(r.data).slice(0, 200);
      console.log(`  ✓ ${ep}: ${preview}`);
      if (!discovery.dataShapes[ep]) {
        discovery.dataShapes[ep] = Array.isArray(r.data)
          ? (r.data[0] ? sampleShape(r.data[0]) : [])
          : sampleShape(r.data);
      }
    }
  }

  // ─── 6. Live / In-Play Endpoints ─────────────────────────────────────────
  console.log("\n━━━ [6] Live / In-Play Endpoints ━━━━━━━━━━━━━━━━━━━━━━━━");
  const liveEndpoints = [
    "/api/live/fixtures",
    "/api/live/scores",
    "/api/live/events",
    "/api/inplay/snapshot",
    "/api/inplay/events",
    "/api/fixtures/live",
    "/api/scores/live",
  ];

  for (const ep of liveEndpoints) {
    const r = await safeGet(`${ORIGIN}${ep}`, headers, ep);
    discovery.endpoints[`GET ${ep}`] = r;
    if (r.ok) {
      const preview = JSON.stringify(r.data).slice(0, 200);
      console.log(`  ✓ ${ep}: ${preview}`);
    }
  }

  // ─── 7. Score Stream Metadata (no long connection, just headers) ──────────
  console.log("\n━━━ [7] Checking SSE Stream Endpoint ━━━━━━━━━━━━━━━━━━━━");
  try {
    const headRes = await axios.head(`${ORIGIN}/api/scores/stream`, { headers, timeout: 5000 });
    discovery.endpoints["HEAD /api/scores/stream"] = {
      ok: true,
      status: headRes.status,
      responseHeaders: headRes.headers,
    };
    console.log("  ✓ SSE stream endpoint exists, headers:", JSON.stringify(headRes.headers).slice(0, 200));
  } catch (e) {
    console.log("  → HEAD not supported, trying GET with short timeout...");
    try {
      const r = await axios.get(`${ORIGIN}/api/scores/stream`, {
        headers: { ...headers, Accept: "text/event-stream" },
        timeout: 3000,
        responseType: "stream",
      });
      discovery.endpoints["GET /api/scores/stream"] = {
        ok: true,
        status: r.status,
        responseHeaders: r.headers,
        note: "SSE stream — long-lived connection",
      };
      r.data.destroy();
      console.log("  ✓ SSE stream: status", r.status, "content-type:", r.headers["content-type"]);
    } catch (e2) {
      console.log("  SSE stream:", e2.response?.status ?? e2.message);
    }
  }

  // ─── 8. Merkle / Oracle Endpoints ────────────────────────────────────────
  console.log("\n━━━ [8] Oracle / Merkle Endpoints ━━━━━━━━━━━━━━━━━━━━━━━");
  const oracleEndpoints = [
    "/api/merkle/snapshot",
    "/api/oracle/snapshot",
    "/api/proofs",
    "/api/merkle/fixture/:id",
    "/api/stable-price/fixture/:id",
  ];

  for (const template of oracleEndpoints) {
    const ep = template.includes(":id")
      ? template.replace(":id", testFixtureIds[0])
      : template;
    const r = await safeGet(`${ORIGIN}${ep}`, headers, ep);
    if (!discovery.endpoints[`GET ${template}`]) discovery.endpoints[`GET ${template}`] = r;
    if (r.ok) {
      console.log(`  ✓ ${ep}: ${JSON.stringify(r.data).slice(0, 200)}`);
    }
  }

  // ─── 9. Summary ──────────────────────────────────────────────────────────
  const successCount = Object.values(discovery.endpoints).filter((e) => e.ok).length;
  const totalCount = Object.keys(discovery.endpoints).length;
  console.log(`\n━━━ Summary ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`  Endpoints tested: ${totalCount}`);
  console.log(`  Successful: ${successCount}`);
  console.log(`  Failed: ${totalCount - successCount}`);
  console.log(`  Fixture IDs found: ${discovery.fixtureIds.join(", ")}`);

  // ─── Save results ─────────────────────────────────────────────────────────
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(discovery, null, 2));
  console.log(`\n✅ Full discovery saved to: ${OUTPUT_FILE}\n`);
}

/** Returns a shape descriptor: { key: typeof value } for one level deep */
function sampleShape(obj) {
  if (!obj || typeof obj !== "object") return { _type: typeof obj };
  if (Array.isArray(obj)) return { _type: "array", _length: obj.length, _item: sampleShape(obj[0]) };
  const shape = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null) shape[k] = "null";
    else if (Array.isArray(v)) shape[k] = `array[${v.length}]`;
    else shape[k] = typeof v;
  }
  return shape;
}

main().catch((e) => {
  console.error("\n❌ Explorer failed:", e.message);
  process.exit(1);
});
