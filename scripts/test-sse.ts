import { getTxLineHeaders } from "../app/src/lib/txline";
import { env } from "../app/src/env.mjs";

const EventSource = require("eventsource");

async function main() {
  console.log("Fetching TxLINE headers...");
  const headers = await getTxLineHeaders();
  console.log("Headers:", JSON.stringify(headers, null, 2));

  console.log("\nConnecting to SSE stream:", `${env.TXLINE_API_ORIGIN}/api/scores/stream`);
  const es = new EventSource(`${env.TXLINE_API_ORIGIN}/api/scores/stream`, {
    headers: headers
  });

  es.onmessage = (event: { data: string }) => {
    console.log("Received raw event:", event.data);
    try {
      const parsed = JSON.parse(event.data);
      console.log("Parsed JSON:", JSON.stringify(parsed, null, 2));
    } catch (e) {
      console.log("Failed to parse as JSON:", e);
    }
  };

  es.onerror = (err: unknown) => {
    console.error("SSE Error:", err);
    es.close();
    process.exit(1);
  };

  // Wait 15 seconds
  setTimeout(() => {
    console.log("Closing stream after 15 seconds.");
    es.close();
    process.exit(0);
  }, 15000);
}

main().catch(console.error);
