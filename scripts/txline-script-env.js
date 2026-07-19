const fs = require("fs");
const path = require("path");

const ENV_PATH = path.resolve(__dirname, "../app/.env.local");

function readEnvFile() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`Cannot find ${ENV_PATH}. Run from the pitch workspace root.`);
  }
  return fs.readFileSync(ENV_PATH, "utf8").split("\n").reduce((acc, line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return acc;
    const idx = trimmed.indexOf("=");
    if (idx === -1) return acc;
    acc[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    return acc;
  }, {});
}

const fileEnv = readEnvFile();

function envOptional(key) {
  return process.env[key] || fileEnv[key];
}

function envRequired(key) {
  const value = envOptional(key);
  if (!value) throw new Error(`${key} is not set in shell or app/.env.local`);
  return value;
}

function txlineOrigin() {
  return envRequired("TXLINE_API_ORIGIN");
}

async function getTxlineAuth(axios, origin = txlineOrigin()) {
  const apiToken = envOptional("TXLINE_CACHED_API_TOKEN");
  const activeTxSig = envOptional("TXLINE_ACTIVE_TX_SIG");
  const guestRes = await axios.post(`${origin}/auth/guest/start`);
  const jwt = guestRes.data?.token;
  if (!jwt) throw new Error("Could not fetch TxLINE guest JWT.");

  const headers = {
    Authorization: `Bearer ${jwt}`,
    Accept: "application/json",
  };
  if (apiToken) headers["X-Api-Token"] = apiToken;

  return {
    jwt,
    apiToken,
    activeTxSig,
    headers,
    mode: apiToken ? "api-token" : "guest",
  };
}

module.exports = {
  envOptional,
  envRequired,
  getTxlineAuth,
  txlineOrigin,
};
