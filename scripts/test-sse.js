const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

const EventSource = require("eventsource");

async function main() {
  const origin = txlineOrigin();
  
  console.log("Fetching guest session JWT from:", `${origin}/auth/guest/start`);
  const auth = await getTxlineAuth(axios, origin);
  
  console.log("Guest JWT:", auth.jwt.slice(0, 15) + "...");
  console.log(auth.apiToken ? `Using API Token: ${auth.apiToken.slice(0, 15)}...` : "No cached API token; using guest-only headers.");
  console.log("Connecting to SSE stream:", `${origin}/api/scores/stream`);

  const es = new EventSource(`${origin}/api/scores/stream`, {
    headers: {
      ...auth.headers,
      "Accept": "text/event-stream"
    }
  });

  es.onmessage = (event) => {
    console.log("Received raw event:", event.data);
    try {
      const parsed = JSON.parse(event.data);
      console.log("Parsed JSON:", JSON.stringify(parsed, null, 2));
    } catch (e) {
      console.log("Failed to parse as JSON:", e);
    }
  };

  es.onerror = (err) => {
    console.error("SSE Error:", err);
    es.close();
    process.exit(1);
  };

  setTimeout(() => {
    console.log("Closing stream after 15 seconds.");
    es.close();
    process.exit(0);
  }, 15000);
}

main().catch(console.error);
