#!/usr/bin/env ts-node
/**
 * scripts/subscribe-txline.ts
 *
 * One-shot CLI that handles the complete TxLINE subscription lifecycle:
 *
 *   1. Reads PLATFORM_OPERATOR_PRIVATE_KEY + all network config from .env.local
 *   2. Scans the operator wallet's recent on-chain history for an existing
 *      TxLINE subscribe transaction — no unnecessary re-subscription.
 *   3. If none found, calls the free-tier `subscribe` instruction on-chain
 *      (Service Level 1, 4 weeks, zero TxL cost).
 *   4. Verifies the recorded txSig by attempting API token activation.
 *   5. Patches TXLINE_ACTIVE_TX_SIG (and TXLINE_API_TOKEN) into .env.local
 *      without touching any other variable.
 *
 * Usage (from workspace root):
 *   npx ts-node scripts/subscribe-txline.ts
 *   # or:
 *   npm run txline:subscribe
 *
 * After this runs, restart `npm run dev` — the server will pick up the new sig
 * automatically. You should NOT need to run this more than once per 4 weeks.
 */

import * as fs from "fs";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  ParsedTransactionWithMeta,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import nacl from "tweetnacl";
import axios from "axios";

// ─── Locate and parse .env.local ─────────────────────────────────────────────

const ENV_PATH = path.resolve(__dirname, "../app/.env.local");

function readEnvFile(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`Cannot find ${ENV_PATH}. Run from the workspace root.`);
  }
  const lines = fs.readFileSync(ENV_PATH, "utf8").split("\n");
  const map: Record<string, string> = {};
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    map[key] = val;
  }
  return map;
}

function requireEnv(map: Record<string, string>, key: string): string {
  const value = map[key];
  if (!value) throw new Error(`${key} is not set in app/.env.local`);
  return value;
}

function writeEnvValue(key: string, value: string): void {
  let content = fs.readFileSync(ENV_PATH, "utf8");
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    content = content.replace(regex, `${key}=${value}`);
  } else {
    content += `\n${key}=${value}`;
  }
  fs.writeFileSync(ENV_PATH, content, "utf8");
  console.log(`  ✅  ${key} written to .env.local`);
}

// ─── Keypair helpers ──────────────────────────────────────────────────────────

function loadKeypair(raw: string): Keypair {
  if (raw.startsWith("[")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  }
  const bs58Module = require("bs58");
  const bs58 = bs58Module.default || bs58Module;
  return Keypair.fromSecretKey(bs58.decode(raw));
}

// ─── Find existing subscription tx ───────────────────────────────────────────

async function findExistingSubscriptionTx(
  connection: Connection,
  walletPubkey: PublicKey,
  txlineProgramId: PublicKey
): Promise<string | null> {
  console.log("\n🔍 Scanning wallet history for existing TxLINE subscription...");

  // Fetch last 3 confirmed signatures for the operator wallet to prevent 429 rate limit
  const sigs = await connection.getSignaturesForAddress(walletPubkey, {
    limit: 50,
  });

  if (sigs.length === 0) {
    console.log("   No transaction history found for this wallet.");
    return null;
  }

  // Check each transaction for TxLINE program involvement
  for (const sigInfo of sigs) {
    if (sigInfo.err) continue; // skip failed txs

    let tx: ParsedTransactionWithMeta | null;
    try {
      tx = await connection.getParsedTransaction(sigInfo.signature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
    } catch {
      continue;
    }

    if (!tx?.transaction?.message?.accountKeys) continue;

    const involvesTxLine = tx.transaction.message.accountKeys.some(
      (k) => k.pubkey.toBase58() === txlineProgramId.toBase58()
    );

    if (involvesTxLine) {
      console.log(`   ✅  Found existing subscription tx: ${sigInfo.signature}`);
      return sigInfo.signature;
    }
  }

  console.log("   No existing subscription found.");
  return null;
}

// ─── Subscribe on-chain (free tier) ──────────────────────────────────────────

async function subscribeOnChain(
  connection: Connection,
  keypair: Keypair,
  txlineProgramId: PublicKey,
  txlTokenMint: PublicKey
): Promise<string> {
  console.log("\n📡 Calling TxLINE subscribe instruction (free tier, 4 weeks)...");

  // We need the TxLINE IDL. Fetch it from on-chain or use a minimal inline version.
  // We'll use anchor's Program.fetch to load the IDL from the chain.
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });

  // Derive PDAs
  const [tokenTreasuryPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("token_treasury_v2")],
    txlineProgramId
  );

  const tokenTreasuryVault = getAssociatedTokenAddressSync(
    txlTokenMint,
    tokenTreasuryPda,
    true,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  const [pricingMatrixPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pricing_matrix")],
    txlineProgramId
  );

  const userTokenAccount = getAssociatedTokenAddressSync(
    txlTokenMint,
    keypair.publicKey,
    false,
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID
  );

  // Check and create Associated Token Account if not initialized
  const ataInfo = await connection.getAccountInfo(userTokenAccount);
  if (!ataInfo) {
    console.log("   user_token_account not initialized. Creating Associated Token Account...");
    const { createAssociatedTokenAccountInstruction } = require("@solana/spl-token");
    const createAtaTx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(
        keypair.publicKey,
        userTokenAccount,
        keypair.publicKey,
        txlTokenMint,
        TOKEN_2022_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID
      )
    );
    const createAtaSig = await provider.sendAndConfirm(createAtaTx, [keypair]);
    console.log(`   ✅  Created Associated Token Account! tx = ${createAtaSig}`);
  }

  // Fetch IDL from chain
  let program: anchor.Program;
  try {
    const idl = await anchor.Program.fetchIdl(txlineProgramId, provider);
    if (!idl) throw new Error("IDL not found on-chain for TxLINE program.");
    program = new anchor.Program(idl, provider);
  } catch (e: any) {
    throw new Error(`Failed to load TxLINE IDL: ${e.message}`);
  }

  const SERVICE_LEVEL_ID = 1; // Free — World Cup & Int Friendlies, 60s delay
  const DURATION_WEEKS = 4;   // Minimum (1 × 28-day period)

  const txSig = await (program.methods as any)
    .subscribe(SERVICE_LEVEL_ID, DURATION_WEEKS)
    .accounts({
      user: keypair.publicKey,
      pricingMatrix: pricingMatrixPda,
      tokenMint: txlTokenMint,
      userTokenAccount,
      tokenTreasuryVault,
      tokenTreasuryPda,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  await connection.confirmTransaction(txSig, "confirmed");
  console.log(`   ✅  Subscribed! txSig = ${txSig}`);
  return txSig;
}

// ─── Activate API token ───────────────────────────────────────────────────────

async function activateApiToken(
  apiOrigin: string,
  keypair: Keypair,
  txSig: string
): Promise<string> {
  console.log("\n🔑 Activating TxLINE API token...");

  // Step 1: guest JWT
  const guestRes = await axios.post(`${apiOrigin}/auth/guest/start`);
  const jwt: string = guestRes.data.token;
  if (!jwt) throw new Error("Guest session did not return a token.");

  // Step 2: sign activation message
  const messageString = `${txSig}::${jwt}`;
  const message = new TextEncoder().encode(messageString);
  const sigBytes = nacl.sign.detached(message, keypair.secretKey);
  const walletSignature = Buffer.from(sigBytes).toString("base64");

  // Step 3: activate
  const activationRes = await axios.post(
    `${apiOrigin}/api/token/activate`,
    { txSig, walletSignature, leagues: [] },
    { headers: { Authorization: `Bearer ${jwt}` } }
  );

  const apiToken: string = activationRes.data?.token ?? activationRes.data;
  if (!apiToken) throw new Error("Activation response did not include a token.");

  console.log("   ✅  API token received.");
  return apiToken;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("\n╔══════════════════════════════════════════╗");
  console.log("║  PITCH — TxLINE Subscription Manager     ║");
  console.log("╚══════════════════════════════════════════╝");

  // 1. Load config from .env.local
  const env = readEnvFile();

  const privateKey = env["PLATFORM_OPERATOR_PRIVATE_KEY"];
  if (!privateKey) {
    console.error("\n❌  PLATFORM_OPERATOR_PRIVATE_KEY is not set in app/.env.local");
    console.error("   Add your operator wallet's private key (base58 or JSON array) to proceed.");
    process.exit(1);
  }

  const rpcUrl = requireEnv(env, "SOLANA_RPC_URL");
  const apiOrigin = requireEnv(env, "TXLINE_API_ORIGIN");
  const txlineProgramId = new PublicKey(requireEnv(env, "TXLINE_PROGRAM_ID"));
  const txlTokenMint = new PublicKey(requireEnv(env, "TXLINE_TOKEN_MINT"));

  const keypair = loadKeypair(privateKey);
  const connection = new Connection(rpcUrl, "confirmed");

  console.log(`\n  Network  : ${rpcUrl}`);
  console.log(`  API      : ${apiOrigin}`);
  console.log(`  Operator : ${keypair.publicKey.toBase58()}`);

  // Check operator balance
  const balance = await connection.getBalance(keypair.publicKey);
  console.log(`  Balance  : ${(balance / 1e9).toFixed(4)} SOL`);
  if (balance < 5000) {
    console.warn("\n  ⚠️  Low balance. You may need to airdrop SOL for transaction fees:");
    console.warn(`     solana airdrop 1 ${keypair.publicKey.toBase58()} --url ${rpcUrl}`);
  }

  // 2. Check if we already have a valid stored txSig
  const storedSig = env["TXLINE_ACTIVE_TX_SIG"];
  const cachedApiToken = env["TXLINE_CACHED_API_TOKEN"];
  let txSig: string;

  if (storedSig && storedSig.length > 60) {
    console.log(`\n  📋 Existing TXLINE_ACTIVE_TX_SIG found in .env.local`);
    console.log(`     ${storedSig.slice(0, 20)}...`);

    const reuse = process.argv.includes("--renew") ? false : true;
    if (reuse) {
      if (cachedApiToken) {
        console.log("     Existing cached API token found. No re-activation needed.");
        console.log("     If the token stops working, rerun with --renew to create a new subscription tx.");
        return;
      }
      console.log("     Attempting activation with existing sig (pass --renew to force new)...");
      txSig = storedSig;
    } else {
      txSig = await subscribeOnChain(connection, keypair, txlineProgramId, txlTokenMint);
    }
  } else {
    // 3. Scan transaction history for existing subscription
    const existingSig = await findExistingSubscriptionTx(
      connection,
      keypair.publicKey,
      txlineProgramId
    );

    if (existingSig) {
      txSig = existingSig;
      writeEnvValue("TXLINE_ACTIVE_TX_SIG", txSig);
    } else {
      // 4. No existing subscription — subscribe now
      txSig = await subscribeOnChain(connection, keypair, txlineProgramId, txlTokenMint);
      writeEnvValue("TXLINE_ACTIVE_TX_SIG", txSig);
    }
  }

  if (txSig !== storedSig) {
    writeEnvValue("TXLINE_ACTIVE_TX_SIG", txSig);
  }

  // 5. Activate API token using the sig
  try {
    const apiToken = await activateApiToken(apiOrigin, keypair, txSig);
    // Store the token as a cache hint (optional — app re-derives it at runtime)
    writeEnvValue("TXLINE_CACHED_API_TOKEN", apiToken);
  } catch (e: any) {
    console.error(`\n❌  Token activation failed: ${e.message}`);
    if (e.response?.data) console.error("   API response:", e.response.data);
    if (e.response?.status === 403 && String(e.response?.data || "").includes("already been used")) {
      console.error("\n   This TxLINE transaction was already used to activate a token.");
      console.error("   If TXLINE_CACHED_API_TOKEN exists, restart the app and use it.");
      console.error("   If the cached token is missing or invalid, rerun with --renew to create a fresh subscription transaction:");
      console.error("   npm run txline:subscribe -- --renew");
      process.exit(1);
    }
    console.error("\n   The txSig has been saved. Check the subscription status and retry:");
    console.error("   npx ts-node scripts/subscribe-txline.ts");
    process.exit(1);
  }

  console.log("\n╔══════════════════════════════════════════╗");
  console.log("║  Done! Restart the dev server:            ║");
  console.log("║    cd app && npm run dev                  ║");
  console.log("╚══════════════════════════════════════════╝\n");
}

main().catch((e) => {
  console.error("\n❌ Fatal:", e.message);
  process.exit(1);
});
