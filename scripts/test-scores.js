const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

async function main() {
  const origin = txlineOrigin();
  const auth = await getTxlineAuth(axios, origin);
  console.log(auth.apiToken ? `Using API Token: ${auth.apiToken.slice(0, 15)}...` : "No cached API token; using guest-only headers.");
  
  const fixtureId = 18198205; // Portugal vs Spain
  console.log(`Fetching scores snapshot for fixtureId ${fixtureId}...`);
  try {
    const response = await axios.get(`${origin}/api/scores/snapshot/${fixtureId}`, {
      headers: auth.headers
    });

    console.log(`Status: ${response.status}`);
    console.log(`Data count: ${response.data?.length ?? 0}`);
    if (response.data?.length > 0) {
      console.log("Last score event:", JSON.stringify(response.data[response.data.length - 1], null, 2));
    } else {
      console.log("No score snapshots returned.");
    }
  } catch (e) {
    console.error("Request failed:", e.message);
  }
}

main().catch(console.error);
