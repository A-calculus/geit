# Geit - The Launch Coverage Match Companion

Geit helps football fans keep one clean screen open during matchday. Pick a match, watch verified moments, share the swing, and open a proof-supported pool when one is available.

## Why Geit Exists

Most match apps show a score. Geit focuses on the feeling around the match: the goal that changed the room, the red card that flipped momentum, the late push, the story worth sending to a friend.

Geit is built for launch coverage first. It does not promise every league, every team, or every football match. The product highlights the matches and moments the current data pipeline supports clearly.

## What Fans Can Do

- **Pick a match fast:** live and upcoming launch-coverage matches appear first, with saved teams pushed forward.
- **Watch verified moments:** goals, cards, penalties, VAR checks, corners, shots, and pressure spells appear as short match-first updates.
- **Share the swing:** turn a moment into a Geit share card without leaving the match view.
- **Challenge a friend:** use Challenges for fan calls where pool settlement is not yet supported.
- **Open supported pools:** only proof-supported pools are presented as open betting surfaces.
- **Track My Edge:** see saved teams, followed players, open positions, and recent activity in one place.

## Proof Tiers

Geit separates match stories from pool support so fans are not misled.

- **Proof-supported pool:** an open pool with a supported settlement path when the result lands.
- **Challenge:** a call fans can preview and share while live settlement support stays guarded.
- **Watch-only moment:** a match moment for Pulse, History, and sharing, not an open pool.

Unsupported match-winner cards never claim proof support. They stay framed as calls, previews, or watch-only context until a supported pool is available.

## Current Demo

The current demo includes the Geit PWA, Pulse match companion mode, SCOUT pool discovery, share cards, receipt pages, My Edge, History highlight recaps, and Supabase-backed launch coverage ingestion.

The app uses verified match activity where available and falls back to **Snapshot mode** when a feed is quiet or temporarily unavailable. Fan-facing live states are kept simple: **Odds live**, **Match feed updating**, **Snapshot mode**, and **Waiting for kickoff**.

## Builder Notes

The public product is **Geit**. Some internal protocol, environment, and Solana program names still use **PITCH** because they belong to the underlying program layer and existing deployment contracts.

From the app workspace:

```bash
cd pitch/app
npm install
cp .env.example .env.local
npm run dev
```

Required environment variables still include names such as `NEXT_PUBLIC_PITCH_SCOUT_PROGRAM_ID` and `NEXT_PUBLIC_PITCH_ORACLE_PROGRAM_ID`. Keep secrets in `.env.local`; do not commit wallets, keypairs, API tokens, or generated local artifacts.

Useful checks:

```bash
npm run build
npm run test:e2e
```
