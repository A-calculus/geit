use anchor_lang::prelude::*;
use pitch_oracle::cpi::accounts::VerifyMatchStat;
use pitch_oracle::program::PitchOracle;
use pitch_oracle::{
    BinaryExpression, Comparison, ScoresBatchSummary, ProofNode, TraderPredicate, StatTerm
};

declare_id!("F6dAg2YGbr25YGqxuuYHX6fr86aJwY1D4SndXANe3iFG");

#[program]
pub mod pitch_scout {
    use super::*;

    pub const PROOF_SUPPORTED: u8 = 0;
    pub const PROOF_GUARDED: u8 = 1;
    pub const SOCIAL_ONLY: u8 = 2;

    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        pool_id: u64,
        fixture_id: i64,
        rule_hash: [u8; 32],
        settlement_rule: PoolSettlementRule,
        proof_tier: u8,
        close_ts: i64,
        fee_bps: u16,
        early_exit_penalty_bps: u16,
    ) -> Result<()> {
        require!(proof_tier <= SOCIAL_ONLY, PitchScoutError::InvalidProofTier);
        require!(fee_bps == 0, PitchScoutError::FeesDisabled);
        require!(early_exit_penalty_bps <= 2_000, PitchScoutError::InvalidFeeBps);
        if proof_tier == PROOF_SUPPORTED {
            require!(!settlement_rule.has_stat_b, PitchScoutError::GuardedProofTier);
        }

        let pool = &mut ctx.accounts.pool;
        pool.pool_id = pool_id;
        pool.fixture_id = fixture_id;
        pool.resolved_outcome = 0;
        pool.total_funds_outcome_a = 0;
        pool.total_funds_outcome_b = 0;
        pool.is_settled = false;
        pool.is_cancelled = false;
        pool.authority = ctx.accounts.authority.key();
        pool.creator = ctx.accounts.authority.key();
        pool.settlement_authority = Pubkey::default();
        pool.vault = pool.key();
        pool.rule_hash = rule_hash;
        pool.stat_key = settlement_rule.stat_key;
        pool.stat_key_b = settlement_rule.stat_key_b;
        pool.has_stat_b = settlement_rule.has_stat_b;
        pool.comparison = settlement_rule.comparison;
        pool.threshold = settlement_rule.threshold;
        pool.binary_expression = settlement_rule.binary_expression;
        pool.proof_tier = proof_tier;
        pool.close_ts = close_ts;
        pool.fee_bps = fee_bps;
        pool.early_exit_penalty_bps = early_exit_penalty_bps;
        pool.settled_ts = 0;
        pool.proof_ts = 0;
        pool.total_fees_accrued = 0;
        pool.bump = ctx.bumps.pool;

        msg!("Pool initialized: id = {}, fixture = {}", pool_id, fixture_id);
        Ok(())
    }

    pub fn place_bet(
        ctx: Context<PlaceBet>,
        outcome: u8,
        amount: u64,
    ) -> Result<()> {
        require!(outcome == 1 || outcome == 2, PitchScoutError::InvalidOutcome);
        require!(amount > 0, PitchScoutError::ZeroAmount);
        
        require!(!ctx.accounts.pool.is_settled, PitchScoutError::PoolAlreadySettled);
        require!(!ctx.accounts.pool.is_cancelled, PitchScoutError::PoolCancelled);
        require!(ctx.accounts.pool.proof_tier == PROOF_SUPPORTED, PitchScoutError::UnsupportedProofTier);
        if ctx.accounts.pool.close_ts > 0 {
            require!(Clock::get()?.unix_timestamp < ctx.accounts.pool.close_ts, PitchScoutError::PoolClosed);
        }
        let pool_key = ctx.accounts.pool.key();

        // 1. Transfer native SOL from user into the pool PDA vault.
        let cpi_accounts = anchor_lang::system_program::Transfer {
            from: ctx.accounts.user.to_account_info(),
            to: ctx.accounts.pool.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(ctx.accounts.system_program.to_account_info(), cpi_accounts);
        anchor_lang::system_program::transfer(cpi_ctx, amount)?;

        // 2. Record or update user bet
        let bet = &mut ctx.accounts.bet;
        bet.pool = pool_key;
        bet.user = ctx.accounts.user.key();
        bet.outcome = outcome;
        bet.amount = bet.amount.checked_add(amount).ok_or(PitchScoutError::Overflow)?;

        // 3. Update pool totals
        let pool = &mut ctx.accounts.pool;
        if outcome == 1 {
            pool.total_funds_outcome_a = pool.total_funds_outcome_a.checked_add(amount).ok_or(PitchScoutError::Overflow)?;
        } else {
            pool.total_funds_outcome_b = pool.total_funds_outcome_b.checked_add(amount).ok_or(PitchScoutError::Overflow)?;
        }

        msg!("Bet placed by {} on outcome {} with amount {}", ctx.accounts.user.key(), outcome, amount);
        Ok(())
    }

    pub fn settle_pool(
        ctx: Context<SettlePool>,
        target_ts: i64,
        fixture_summary: ScoresBatchSummary,
        fixture_proof: Vec<ProofNode>,
        main_tree_proof: Vec<ProofNode>,
        predicate: TraderPredicate,
        stat_a: StatTerm,
        stat_b: Option<StatTerm>,
        binary_expression: Option<BinaryExpression>,
    ) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        require!(!pool.is_settled, PitchScoutError::PoolAlreadySettled);
        require!(!pool.is_cancelled, PitchScoutError::PoolCancelled);
        require!(pool.proof_tier == PROOF_SUPPORTED, PitchScoutError::UnsupportedProofTier);
        require!(pool.fixture_id == fixture_summary.fixture_id, PitchScoutError::FixtureMismatch);
        require!(stat_a.stat_to_prove.key == pool.stat_key, PitchScoutError::RuleMismatch);
        require!(pool.has_stat_b == stat_b.is_some(), PitchScoutError::RuleMismatch);
        if let Some(stat_b_value) = &stat_b {
            require!(stat_b_value.stat_to_prove.key == pool.stat_key_b, PitchScoutError::RuleMismatch);
        }
        require!(matches_binary_expression(&binary_expression, pool.binary_expression), PitchScoutError::RuleMismatch);

        let resolved_outcome = derive_outcome_and_validate_predicate(pool, &predicate, &stat_a, stat_b.as_ref())?;

        msg!("SettlePool: Calling pitch_oracle to verify match stats...");

        // 1. Execute CPI to pitch_oracle
        let cpi_program = ctx.accounts.pitch_oracle_program.to_account_info();
        let cpi_accounts = VerifyMatchStat {
            txline_program: ctx.accounts.txline_program.to_account_info(),
            daily_scores_merkle_roots: ctx.accounts.daily_scores_merkle_roots.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(cpi_program, cpi_accounts);
        
        pitch_oracle::cpi::verify_match_stat(
            cpi_ctx,
            target_ts,
            fixture_summary,
            fixture_proof,
            main_tree_proof,
            predicate,
            stat_a,
            stat_b,
            binary_expression,
        )?;

        // 2. Oracle validation verified that the predicate is true -> settle the pool
        pool.is_settled = true;
        pool.resolved_outcome = resolved_outcome;
        pool.proof_ts = target_ts;
        pool.settled_ts = Clock::get()?.unix_timestamp;

        msg!("Pool {} successfully settled. Winning outcome: {}", pool.pool_id, resolved_outcome);
        Ok(())
    }

    pub fn cancel_pool(ctx: Context<CancelPool>) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        require!(!pool.is_settled, PitchScoutError::PoolAlreadySettled);
        pool.is_cancelled = true;
        msg!("Pool {} cancelled. Users can claim refunds.", pool.pool_id);
        Ok(())
    }

    pub fn claim_refund(ctx: Context<ClaimRefund>) -> Result<()> {
        let pool = &ctx.accounts.pool;
        let bet = &mut ctx.accounts.bet;
        require!(pool.is_cancelled, PitchScoutError::PoolNotCancelled);
        require!(bet.amount > 0, PitchScoutError::NoActiveBet);

        let refund_amount = bet.amount;
        bet.amount = 0;

        transfer_lamports_from_pool(
            &pool.to_account_info(),
            &ctx.accounts.user.to_account_info(),
            refund_amount,
        )?;

        msg!("Refund claimed: {} lamports", refund_amount);
        Ok(())
    }

    pub fn early_exit(
        ctx: Context<EarlyExit>,
    ) -> Result<()> {
        let pool = &mut ctx.accounts.pool;
        let bet = &mut ctx.accounts.bet;

        require!(!pool.is_settled, PitchScoutError::PoolAlreadySettled);
        require!(!pool.is_cancelled, PitchScoutError::PoolCancelled);
        require!(bet.amount > 0, PitchScoutError::NoActiveBet);

        let penalty_amount = (bet.amount as u128)
            .checked_mul(pool.early_exit_penalty_bps as u128)
            .ok_or(PitchScoutError::Overflow)?
            .checked_div(10_000)
            .ok_or(PitchScoutError::Overflow)? as u64;
        let refund_amount = bet.amount
            .checked_sub(penalty_amount)
            .ok_or(PitchScoutError::Overflow)?;

        if bet.outcome == 1 {
            pool.total_funds_outcome_a = pool.total_funds_outcome_a
                .checked_sub(bet.amount)
                .ok_or(PitchScoutError::Overflow)?;
        } else if bet.outcome == 2 {
            pool.total_funds_outcome_b = pool.total_funds_outcome_b
                .checked_sub(bet.amount)
                .ok_or(PitchScoutError::Overflow)?;
        } else {
            return err!(PitchScoutError::InvalidOutcome);
        }

        pool.total_fees_accrued = pool.total_fees_accrued
            .checked_add(penalty_amount)
            .ok_or(PitchScoutError::Overflow)?;
        bet.amount = 0;

        transfer_lamports_from_pool(
            &pool.to_account_info(),
            &ctx.accounts.user.to_account_info(),
            refund_amount,
        )?;

        msg!("Early exit processed. Refund: {}, penalty: {}", refund_amount, penalty_amount);
        Ok(())
    }

    pub fn claim_payout(
        ctx: Context<ClaimPayout>,
    ) -> Result<()> {
        let pool = &ctx.accounts.pool;
        let bet = &mut ctx.accounts.bet;
        
        require!(pool.is_settled, PitchScoutError::PoolNotSettled);
        require!(!pool.is_cancelled, PitchScoutError::PoolCancelled);
        require!(bet.amount > 0, PitchScoutError::NoActiveBet);
        require!(bet.outcome == pool.resolved_outcome, PitchScoutError::BetLost);

        // Calculate proportional winnings
        // Share = bet.amount / total_winning_bets * total_pool_funds
        let total_winning_funds = if pool.resolved_outcome == 1 {
            pool.total_funds_outcome_a
        } else {
            pool.total_funds_outcome_b
        };

        let total_pool_funds = pool.total_funds_outcome_a
            .checked_add(pool.total_funds_outcome_b)
            .ok_or(PitchScoutError::Overflow)?;
        require!(total_winning_funds > 0, PitchScoutError::NoWinningFunds);

        let payout_amount = (bet.amount as u128)
            .checked_mul(total_pool_funds as u128)
            .ok_or(PitchScoutError::Overflow)?
            .checked_div(total_winning_funds as u128)
            .ok_or(PitchScoutError::Overflow)? as u64;

        bet.amount = 0; // Prevent double claim

        transfer_lamports_from_pool(
            &pool.to_account_info(),
            &ctx.accounts.user.to_account_info(),
            payout_amount,
        )?;

        msg!("Payout claimed: {} lamports", payout_amount);
        Ok(())
    }
}

fn derive_outcome_and_validate_predicate(
    pool: &PoolState,
    predicate: &TraderPredicate,
    stat_a: &StatTerm,
    stat_b: Option<&StatTerm>,
) -> Result<u8> {
    let lhs = if pool.binary_expression == 1 {
        let rhs = stat_b.ok_or(PitchScoutError::RuleMismatch)?.stat_to_prove.value;
        stat_a.stat_to_prove.value
            .checked_sub(rhs)
            .ok_or(PitchScoutError::Overflow)?
    } else {
        stat_a.stat_to_prove.value
    };

    let yes_won = compare_i32(lhs, pool.comparison, pool.threshold)?;
    let expected = expected_predicate_for_result(pool.comparison, pool.threshold, yes_won)?;
    require!(
        predicate.threshold == expected.threshold && comparison_matches(&predicate.comparison, expected.comparison),
        PitchScoutError::PredicateMismatch
    );

    Ok(if yes_won { 1 } else { 2 })
}

struct ExpectedPredicate {
    threshold: i32,
    comparison: u8,
}

fn expected_predicate_for_result(comparison: u8, threshold: i32, yes_won: bool) -> Result<ExpectedPredicate> {
    if yes_won {
        return Ok(ExpectedPredicate { threshold, comparison });
    }
    match comparison {
        0 => Ok(ExpectedPredicate { threshold: threshold.checked_add(1).ok_or(PitchScoutError::Overflow)?, comparison: 1 }),
        1 => Ok(ExpectedPredicate { threshold: threshold.checked_sub(1).ok_or(PitchScoutError::Overflow)?, comparison: 0 }),
        2 => err!(PitchScoutError::UnsupportedNoPredicate),
        _ => err!(PitchScoutError::RuleMismatch),
    }
}

fn compare_i32(lhs: i32, comparison: u8, threshold: i32) -> Result<bool> {
    match comparison {
        0 => Ok(lhs > threshold),
        1 => Ok(lhs < threshold),
        2 => Ok(lhs == threshold),
        _ => err!(PitchScoutError::RuleMismatch),
    }
}

fn comparison_matches(comparison: &Comparison, expected: u8) -> bool {
    matches!(
        (comparison, expected),
        (Comparison::GreaterThan, 0) | (Comparison::LessThan, 1) | (Comparison::EqualTo, 2)
    )
}

fn matches_binary_expression(value: &Option<BinaryExpression>, expected: u8) -> bool {
    matches!((value, expected), (None, 0) | (Some(BinaryExpression::Subtract), 1))
}

fn transfer_lamports_from_pool<'info>(
    pool_info: &AccountInfo<'info>,
    recipient_info: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    let rent_reserve = Rent::get()?.minimum_balance(PoolState::SPACE);
    let pool_lamports = **pool_info.try_borrow_lamports()?;
    let available = pool_lamports
        .checked_sub(rent_reserve)
        .ok_or(PitchScoutError::InsufficientVaultFunds)?;
    require!(available >= amount, PitchScoutError::InsufficientVaultFunds);

    **pool_info.try_borrow_mut_lamports()? = pool_lamports
        .checked_sub(amount)
        .ok_or(PitchScoutError::Overflow)?;
    **recipient_info.try_borrow_mut_lamports()? = recipient_info
        .lamports()
        .checked_add(amount)
        .ok_or(PitchScoutError::Overflow)?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(pool_id: u64)]
pub struct InitializePool<'info> {
    #[account(
        init,
        payer = authority,
        space = PoolState::SPACE,
        seeds = [b"pool", pool_id.to_le_bytes().as_ref()],
        bump
    )]
    pub pool: Account<'info, PoolState>,

    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, PoolState>,

    #[account(
        init_if_needed,
        payer = user,
        space = 8 + 32 + 32 + 1 + 8,
        seeds = [b"bet", pool.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub bet: Account<'info, UserBet>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettlePool<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, PoolState>,

    pub caller: Signer<'info>,

    pub pitch_oracle_program: Program<'info, PitchOracle>,

    /// CHECK: Validated by the pitch_oracle CPI call
    pub txline_program: AccountInfo<'info>,
    /// CHECK: Validated by the pitch_oracle CPI call
    pub daily_scores_merkle_roots: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CancelPool<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        constraint = pool.authority == authority.key()
    )]
    pub pool: Account<'info, PoolState>,

    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct ClaimRefund<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, PoolState>,

    #[account(
        mut,
        seeds = [b"bet", pool.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub bet: Account<'info, UserBet>,

    #[account(mut)]
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct ClaimPayout<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, PoolState>,

    #[account(
        mut,
        seeds = [b"bet", pool.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub bet: Account<'info, UserBet>,

    #[account(mut)]
    pub user: Signer<'info>,

}

#[derive(Accounts)]
pub struct EarlyExit<'info> {
    #[account(
        mut,
        seeds = [b"pool", pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump
    )]
    pub pool: Account<'info, PoolState>,

    #[account(
        mut,
        seeds = [b"bet", pool.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub bet: Account<'info, UserBet>,

    #[account(mut)]
    pub user: Signer<'info>,

}

#[account]
pub struct PoolState {
    pub pool_id: u64,
    pub fixture_id: i64,
    pub resolved_outcome: u8,
    pub total_funds_outcome_a: u64,
    pub total_funds_outcome_b: u64,
    pub is_settled: bool,
    pub is_cancelled: bool,
    pub authority: Pubkey,
    pub vault: Pubkey,
    pub bump: u8,
    pub creator: Pubkey,
    pub settlement_authority: Pubkey,
    pub rule_hash: [u8; 32],
    pub stat_key: u32,
    pub stat_key_b: u32,
    pub has_stat_b: bool,
    pub comparison: u8,
    pub threshold: i32,
    pub binary_expression: u8,
    pub proof_tier: u8,
    pub close_ts: i64,
    pub fee_bps: u16,
    pub early_exit_penalty_bps: u16,
    pub settled_ts: i64,
    pub proof_ts: i64,
    pub total_fees_accrued: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct PoolSettlementRule {
    pub stat_key: u32,
    pub stat_key_b: u32,
    pub has_stat_b: bool,
    /// 0 = greater_than, 1 = less_than, 2 = equal_to.
    pub comparison: u8,
    pub threshold: i32,
    /// 0 = none, 1 = subtract.
    pub binary_expression: u8,
}

impl PoolState {
    pub const SPACE: usize = 8 + 320;
}

#[account]
pub struct UserBet {
    pub pool: Pubkey,
    pub user: Pubkey,
    pub outcome: u8,
    pub amount: u64,
}

#[error_code]
pub enum PitchScoutError {
    #[msg("Invalid outcome. Choose 1 or 2.")]
    InvalidOutcome,
    #[msg("Amount must be greater than zero.")]
    ZeroAmount,
    #[msg("Pool has already been settled.")]
    PoolAlreadySettled,
    #[msg("Pool has not been settled yet.")]
    PoolNotSettled,
    #[msg("No active bet found for this user in this pool.")]
    NoActiveBet,
    #[msg("Bet did not win.")]
    BetLost,
    #[msg("Calculation overflow.")]
    Overflow,
    #[msg("Pool is closed.")]
    PoolClosed,
    #[msg("Fee basis points are out of range.")]
    InvalidFeeBps,
    #[msg("No winning funds available for payout.")]
    NoWinningFunds,
    #[msg("Proof fixture does not match pool fixture.")]
    FixtureMismatch,
    #[msg("Pool vault does not have enough available lamports.")]
    InsufficientVaultFunds,
    #[msg("Pool proof tier is invalid.")]
    InvalidProofTier,
    #[msg("Only proof-supported pools can use this instruction.")]
    UnsupportedProofTier,
    #[msg("This proof tier is guarded and cannot be marked proof-supported.")]
    GuardedProofTier,
    #[msg("Settlement rule proof inputs do not match the initialized pool rule.")]
    RuleMismatch,
    #[msg("Proof predicate does not match the derived pool result.")]
    PredicateMismatch,
    #[msg("The inverse predicate for equal-to markets is not supported yet.")]
    UnsupportedNoPredicate,
    #[msg("Pool has been cancelled.")]
    PoolCancelled,
    #[msg("Pool has not been cancelled.")]
    PoolNotCancelled,
    #[msg("Protocol settlement fees are disabled until fee deduction is implemented.")]
    FeesDisabled,
}
