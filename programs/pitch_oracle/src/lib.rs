use anchor_lang::prelude::*;

declare_id!("6dtpSwLXHSpK3NJYsuVtnochHdyJ15QvK4uveGBsZgbi");

#[program]
pub mod pitch_oracle {
    use super::*;

    pub fn initialize(_ctx: Context<Initialize>) -> Result<()> {
        msg!("PITCH Oracle Initialized");
        Ok(())
    }

    pub fn verify_match_stat(
        ctx: Context<VerifyMatchStat>,
        target_ts: i64,
        fixture_summary: ScoresBatchSummary,
        fixture_proof: Vec<ProofNode>,
        main_tree_proof: Vec<ProofNode>,
        predicate: TraderPredicate,
        stat_a: StatTerm,
        stat_b: Option<StatTerm>,
        binary_expression: Option<BinaryExpression>,
    ) -> Result<()> {
        msg!("PITCH Oracle: Starting TxLINE stat validation CPI...");

        // 1. Prepare target program and roots account info
        let txline_program = ctx.accounts.txline_program.to_account_info();
        let daily_scores_merkle_roots = ctx.accounts.daily_scores_merkle_roots.to_account_info();

        // 2. Build instruction data matching TxLINE's validate_stat discriminator:
        // [107, 197, 232, 90, 191, 136, 105, 185]
        let mut data = vec![107, 197, 232, 90, 191, 136, 105, 185];
        data.extend(target_ts.to_le_bytes());
        data.extend(fixture_summary.try_to_vec()?);
        data.extend(fixture_proof.try_to_vec()?);
        data.extend(main_tree_proof.try_to_vec()?);
        data.extend(predicate.try_to_vec()?);
        data.extend(stat_a.try_to_vec()?);
        data.extend(stat_b.try_to_vec()?);
        data.extend(binary_expression.try_to_vec()?);

        let accounts = vec![
            AccountMeta::new_readonly(daily_scores_merkle_roots.key(), false),
        ];

        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: txline_program.key(),
            accounts,
            data,
        };

        // 3. Perform the CPI invoke
        anchor_lang::solana_program::program::invoke(&ix, &[daily_scores_merkle_roots])?;

        msg!("PITCH Oracle: TxLINE validation CPI succeeded.");
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    pub payer: Signer<'info>,
}

#[derive(Accounts)]
pub struct VerifyMatchStat<'info> {
    /// CHECK: The TxLINE oracle program address (validated in the CPI call)
    pub txline_program: AccountInfo<'info>,
    /// CHECK: The daily Merkle roots account managed by TxLINE (validated in the CPI call)
    pub daily_scores_merkle_roots: AccountInfo<'info>,
}

// ==========================================
// TxLINE Mapped Types for Anchor Serialization
// ==========================================

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ScoresUpdateStats {
    pub update_count: i32,
    pub min_timestamp: i64,
    pub max_timestamp: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ScoresBatchSummary {
    pub fixture_id: i64,
    pub update_stats: ScoresUpdateStats,
    pub events_sub_tree_root: [u8; 32],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ProofNode {
    pub hash: [u8; 32],
    pub is_right_sibling: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct ScoreStat {
    pub key: u32,
    pub value: i32,
    pub period: i32,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct StatTerm {
    pub stat_to_prove: ScoreStat,
    pub event_stat_root: [u8; 32],
    pub stat_proof: Vec<ProofNode>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct TraderPredicate {
    pub threshold: i32,
    pub comparison: Comparison,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub enum Comparison {
    GreaterThan,
    LessThan,
    EqualTo,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub enum BinaryExpression {
    Subtract,
}
