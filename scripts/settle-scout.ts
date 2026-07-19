import * as anchor from "@coral-xyz/anchor";
import { Keypair, PublicKey } from "@solana/web3.js";
import fs from "fs";
import path from "path";
import os from "os";

type SettlementRule = {
  statKey?: number;
  statKey2?: number;
  binaryExpression?: "subtract";
  comparison: "greater_than" | "less_than" | "equal_to";
  threshold: number;
};

type Candidate = {
  poolId: number;
  fixtureId: number;
  status: string;
  question: string;
  settlementRule?: SettlementRule;
  proofHint?: string;
};

type Decision = "settled" | "skipped" | "failed";

const args = new Set(process.argv.slice(2));
const execute = args.has("--execute");
const fileEnv = readEnvFile();
const appOrigin = envRequired("NEXT_PUBLIC_APP_ORIGIN", "APP_ORIGIN");
const rpcUrl = envRequired("SOLANA_RPC_URL", "NEXT_PUBLIC_SOLANA_RPC_URL");
const scoutProgramId = new PublicKey(envRequired("NEXT_PUBLIC_PITCH_SCOUT_PROGRAM_ID"));
const oracleProgramId = new PublicKey(envRequired("NEXT_PUBLIC_PITCH_ORACLE_PROGRAM_ID"));
const txlineProgramId = new PublicKey(envRequired("TXLINE_PROGRAM_ID", "NEXT_PUBLIC_TXLINE_PROGRAM_ID"));

async function main() {
  const scan = await fetchJson<{ candidates: Candidate[] }>(`${appOrigin}/api/scout/settlement/scan`);
  const candidates = scan.candidates || [];
  console.log(`[SCOUT keeper] ${execute ? "EXECUTE" : "DRY-RUN"} mode. Candidates: ${candidates.length}`);

  const program = execute ? buildProgram() : null;
  const results: Array<{ poolId: number; decision: Decision; reason?: string; txSig?: string; outcome?: 1 | 2 }> = [];

  for (const candidate of candidates) {
    try {
      if (candidate.status !== "ready" || !candidate.proofHint || !candidate.settlementRule) {
        results.push({ poolId: candidate.poolId, decision: "skipped", reason: candidate.status });
        continue;
      }

      const validation = await fetchJson<any>(`${appOrigin}${candidate.proofHint}`);
      const resolvedOutcome = resolveOutcome(candidate.settlementRule, validation);
      if (!execute || !program) {
        results.push({ poolId: candidate.poolId, decision: "skipped", reason: `dry-run outcome=${resolvedOutcome}`, outcome: resolvedOutcome });
        continue;
      }

      const txSig = await submitSettlement(program, candidate, validation, resolvedOutcome);
      results.push({ poolId: candidate.poolId, decision: "settled", txSig, outcome: resolvedOutcome });
    } catch (error: any) {
      results.push({ poolId: candidate.poolId, decision: "failed", reason: error.message });
    }
  }

  for (const result of results) {
    const suffix = result.txSig ? ` tx=${result.txSig}` : result.reason ? ` reason=${result.reason}` : "";
    console.log(`${result.decision.toUpperCase()} pool=${result.poolId}${result.outcome ? ` outcome=${result.outcome}` : ""}${suffix}`);
  }
}

function buildProgram() {
  const keypair = loadKeypair();
  const connection = new anchor.web3.Connection(rpcUrl, "confirmed");
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);
  const idlPath = path.join(process.cwd(), "app/src/generated/idl/pitch_scout.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
  return new anchor.Program(idl, provider);
}

async function submitSettlement(program: anchor.Program, candidate: Candidate, validation: any, resolvedOutcome: 1 | 2) {
  const targetTs = validation.summary.updateStats.minTimestamp;
  const epochDay = Math.floor(targetTs / (24 * 60 * 60 * 1000));
  const [dailyScoresPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("daily_scores_roots"), new anchor.BN(epochDay).toArrayLike(Buffer, "le", 2)],
    txlineProgramId,
  );
  const poolIdBn = new anchor.BN(candidate.poolId);
  const [poolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), poolIdBn.toArrayLike(Buffer, "le", 8)],
    scoutProgramId,
  );

  const statB = validation.statToProve2
    ? {
        statToProve: validation.statToProve2,
        eventStatRoot: toBytes32(validation.eventStatRoot),
        statProof: toProofNodes(validation.statProof2),
      }
    : null;

  const binaryExpression = candidate.settlementRule?.binaryExpression === "subtract" ? { subtract: {} } : null;

  return (program.methods as any)
    .settlePool(
      new anchor.BN(targetTs),
      {
        fixtureId: new anchor.BN(validation.summary.fixtureId),
        updateStats: {
          updateCount: validation.summary.updateStats.updateCount,
          minTimestamp: new anchor.BN(validation.summary.updateStats.minTimestamp),
          maxTimestamp: new anchor.BN(validation.summary.updateStats.maxTimestamp),
        },
        eventsSubTreeRoot: toBytes32(validation.summary.eventStatsSubTreeRoot),
      },
      toProofNodes(validation.subTreeProof),
      toProofNodes(validation.mainTreeProof),
      predicateForOutcome(candidate.settlementRule!, resolvedOutcome),
      {
        statToProve: validation.statToProve,
        eventStatRoot: toBytes32(validation.eventStatRoot),
        statProof: toProofNodes(validation.statProof),
      },
      statB,
      binaryExpression,
    )
    .accounts({
      pool: poolPda,
      caller: program.provider.publicKey,
      pitchOracleProgram: oracleProgramId,
      txlineProgram: txlineProgramId,
      dailyScoresMerkleRoots: dailyScoresPda,
    })
    .rpc();
}

function resolveOutcome(rule: SettlementRule, validation: any): 1 | 2 {
  const a = validation.statToProve?.value ?? 0;
  const b = validation.statToProve2?.value ?? 0;
  const lhs = rule.binaryExpression === "subtract" ? a - b : a;
  const won =
    rule.comparison === "greater_than" ? lhs > rule.threshold :
    rule.comparison === "less_than" ? lhs < rule.threshold :
    lhs === rule.threshold;
  return won ? 1 : 2;
}

function comparisonToAnchor(comparison: SettlementRule["comparison"]) {
  if (comparison === "less_than") return { lessThan: {} };
  if (comparison === "equal_to") return { equalTo: {} };
  return { greaterThan: {} };
}

function predicateForOutcome(rule: SettlementRule, outcome: 1 | 2) {
  if (outcome === 1) {
    return {
      threshold: rule.threshold,
      comparison: comparisonToAnchor(rule.comparison),
    };
  }
  if (rule.comparison === "greater_than") {
    return {
      threshold: rule.threshold + 1,
      comparison: { lessThan: {} },
    };
  }
  if (rule.comparison === "less_than") {
    return {
      threshold: rule.threshold - 1,
      comparison: { greaterThan: {} },
    };
  }
  throw new Error("NO settlement for equal_to predicates is not supported yet");
}

function toProofNodes(nodes: Array<{ hash: string | number[] | Uint8Array; isRightSibling: boolean }> = []) {
  return nodes.map((node) => ({
    hash: toBytes32(node.hash),
    isRightSibling: node.isRightSibling,
  }));
}

function toBytes32(value: string | number[] | Uint8Array): number[] {
  const bytes = Array.isArray(value)
    ? Uint8Array.from(value)
    : value instanceof Uint8Array
      ? value
      : value.startsWith("0x")
        ? Buffer.from(value.slice(2), "hex")
        : Buffer.from(value, "base64");
  if (bytes.length !== 32) throw new Error(`Expected 32 bytes, received ${bytes.length}`);
  return Array.from(bytes);
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

function loadKeypair(): Keypair {
  const raw = envOptional("KEEPER_PRIVATE_KEY") || envOptional("PLATFORM_OPERATOR_PRIVATE_KEY");
  if (raw) {
    if (raw.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    const bs58Module = require("bs58");
    const bs58 = bs58Module.default || bs58Module;
    return Keypair.fromSecretKey(bs58.decode(raw));
  }
  const keypairPath = envOptional("ANCHOR_WALLET") || path.join(os.homedir(), ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keypairPath, "utf8"))));
}

function readEnvFile(): Record<string, string> {
  const envPath = path.join(process.cwd(), "app/.env.local");
  if (!fs.existsSync(envPath)) return {};
  return fs.readFileSync(envPath, "utf8").split("\n").reduce<Record<string, string>>((acc, line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return acc;
    const idx = trimmed.indexOf("=");
    if (idx === -1) return acc;
    acc[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    return acc;
  }, {});
}

function envOptional(primary: string, ...aliases: string[]): string | undefined {
  for (const key of [primary, ...aliases]) {
    const value = process.env[key] || fileEnv[key];
    if (value) return value;
  }
  return undefined;
}

function envRequired(primary: string, ...aliases: string[]): string {
  const value = envOptional(primary, ...aliases);
  if (!value) throw new Error(`Missing required env ${[primary, ...aliases].join(" or ")} in shell or app/.env.local`);
  return value;
}

main().catch((error) => {
  console.error("[SCOUT keeper] fatal:", error.message);
  process.exit(1);
});
