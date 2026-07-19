const axios = require("axios");
const { getTxlineAuth, txlineOrigin } = require("./txline-script-env");

async function main() {
  const origin = txlineOrigin();
  
  console.log("Fetching guest session JWT from:", `${origin}/auth/guest/start`);
  const auth = await getTxlineAuth(axios, origin);
  
  console.log("Guest JWT:", auth.jwt.slice(0, 15) + "...");
  console.log(auth.apiToken ? `Using API Token: ${auth.apiToken.slice(0, 15)}...` : "No cached API token; using guest-only headers.");
  if (auth.activeTxSig && !auth.apiToken) console.log("TXLINE_ACTIVE_TX_SIG is set; run subscribe/renew to cache an API token if this endpoint is rate-limited.");
  
  console.log("Fetching fixtures snapshot...");
  const response = await axios.get(`${origin}/api/fixtures/snapshot`, {
    headers: auth.headers
  });

  console.log(`Fetched ${response.data?.length ?? 0} fixtures.`);
  if (response.data?.length > 0) {
    console.log("All fixtures:");
    response.data.forEach((f, idx) => {
      console.log(`[${idx}] ID: ${f.FixtureId} - ${f.Participant1} vs ${f.Participant2} (${f.Competition})`);
    });
  } else {
    console.log("No fixtures returned.");
  }
}

main().catch(console.error);
