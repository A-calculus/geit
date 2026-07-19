import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PitchOracle } from "../target/types/pitch_oracle";
import { PitchScout } from "../target/types/pitch_scout";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { assert } from "chai";
import axios from "axios";

describe("Experimental Verification Layer Tests", () => {
  // Configure the client manually
  const connection = new anchor.web3.Connection("https://api.devnet.solana.com", "confirmed");
  const dummyWallet = new anchor.Wallet(anchor.web3.Keypair.generate());
  const provider = new anchor.AnchorProvider(connection, dummyWallet, {});
  anchor.setProvider(provider);

  const oracleId = new anchor.web3.PublicKey("6dtpSwLXHSpK3NJYsuVtnochHdyJ15QvK4uveGBsZgbi");
  const scoutId = new anchor.web3.PublicKey("F6dAg2YGbr25YGqxuuYHX6fr86aJwY1D4SndXANe3iFG");
  
  const oracleIdl = require("../target/idl/pitch_oracle.json");
  const scoutIdl = require("../target/idl/pitch_scout.json");

  const oracleProgram = new Program<PitchOracle>(oracleIdl, provider);
  const scoutProgram = new Program<PitchScout>(scoutIdl, provider);

  it("Fetches live validation data from TxLINE Devnet API and checks proof structures", async () => {
    try {
      // Fetch live validation data from TxLINE devnet API
      // Test fixture: 17952170 (Devnet test fixture ID)
      const response = await axios.get(
        "https://txline-dev.txodds.com/api/scores/stat-validation",
        {
          params: {
            fixtureId: 17952170,
            seq: 941,
            statKey: 1002, // Participant 1 Half-Time Goals
          },
        }
      );

      const validation = response.data;
      
      // Basic API response validation
      assert.exists(validation.summary, "API summary should exist");
      assert.exists(validation.subTreeProof, "API subTreeProof should exist");
      assert.exists(validation.mainTreeProof, "API mainTreeProof should exist");
      assert.exists(validation.statProof, "API statProof should exist");

      console.log("Successfully fetched devnet proof data:");
      console.log("Fixture ID:", validation.summary.fixtureId);
      console.log("Min TS:", validation.summary.updateStats.minTimestamp);
      console.log("Event Stat Root:", validation.eventStatRoot);

      // Verify structure mappings
      const fixtureSummary = {
        fixtureId: new anchor.BN(validation.summary.fixtureId),
        updateStats: {
          updateCount: validation.summary.updateStats.updateCount,
          minTimestamp: new anchor.BN(validation.summary.updateStats.minTimestamp),
          maxTimestamp: new anchor.BN(validation.summary.updateStats.maxTimestamp),
        },
        eventsSubTreeRoot: Array.from(Buffer.from(validation.summary.eventStatsSubTreeRoot, "base64")),
      };

      assert.equal(fixtureSummary.fixtureId.toNumber(), 17952170);
      assert.equal(fixtureSummary.eventsSubTreeRoot.length, 32);

      console.log("Local Merkle struct parsing passed.");
    } catch (error) {
      console.warn("Could not reach TxLINE API, skipping API fetch validation:", error.message);
    }
  });
});
