<p align="center">
  <img src="assets/readme/geit-wordmark-source.png" width="240" alt="Geit wordmark" />
</p>

<h1 align="center">Geit: Your live football companion built for the heat of the match</h1>

<p align="center">
  Feel the moment. Read the match. Share the call. Back only what can be proved.
</p>

<p align="center">
  <img src="assets/readme/geit-app-icon.png" width="76" alt="Geit app icon" />
</p>

<p align="center">
  <a href="https://drive.google.com/drive/folders/1L4UaIdwyEavNdXL0tQoBcQ-DSRZRSPFV?usp=drive_link"><strong>Watch the demo</strong></a>
  &nbsp;|&nbsp;
  <a href="https://github.com/A-calculus/geit">Main repository</a>
  &nbsp;|&nbsp;
  <a href="https://github.com/A-calculus/pitch">App repository</a>
  &nbsp;|&nbsp;
  <a href="https://github.com/A-calculus/pitch/blob/main/architectural-doc.md">Architecture</a>
</p>

---

## The Match Is Happening Now

Football fans do not experience a match as a final score waiting at the end of ninety minutes. They experience the late goal that changes the room, the red card that changes the shape of the game, the VAR pause where everyone stops breathing, and the pressure that makes a friend reach for their phone.

Most live products split those feelings apart. A score app shows the result. A sportsbook shows a market. A social feed shows reactions after the moment has already passed.

**Geit keeps the story in one place.** This product is the screen a fan keeps open during the match: choose a fixture, follow verified activity as it arrives, understand the swing, feel the important update, share the moment, and take a position only when there is a proof-supported settlement path.

> **Matchday loop:** Pick a match -> Follow live moments -> Understand the story -> Back a pool if available -> Share your call

<p align="center">
  <img src="app/public/images/geit-live-moment-18257865-1189-1086.png" width="420" alt="Geit late-goal share card for France versus England" />
</p>

<p align="center"><em>A Geit live-moment card turns France vs England at 97' into something a fan can understand and send: the score swing, a concise story, an optional call, and a small verification watermark.</em></p>

<!-- <p align="center">
  <img src="assets/readme/geit-share-preview.png" width="820" alt="Geit share card preview" />
</p> -->

<p align="center">
  <img src="assets/readme/stadium.jpeg" width="820" alt="Football stadium under match lights" />
</p>

## Why Geit Exists

### The gap

Football has always had a second conversation running beside the broadcast:

- Who is taking control?
- Was that the moment the match turned?
- Is the underdog still alive?
- What does that card, corner, or substitution change?
- Is this a moment worth sending to the group chat?

Fans already answer these questions emotionally. Geit gives them a clear, data-backed match surface without making them learn a trading terminal or pretend that every football opinion needs a financial market.

This product will not ask a fan to create content from nothing. It will give the fan a verified moment worth reacting to: a late goal, a card, a penalty, a VAR check when it is actually sent, or a pressure run supported by real activity. The card, story, timeline, and replay will all begin from the same normalized match record, so the feeling remains tied to what happened on the pitch. [Read the live-moment and story rules in the app architecture.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L350-L378)

### How this product will show up on matchday

Geit is not trying to replace the broadcast, a full statistical analysis suite, fantasy football, or a traditional sportsbook. It sits beside the match and does five useful things well:

1. **Shows what changed** through a verified live-moment timeline.
2. **Explains why it matters** with score, match state, pressure, and a factual story.
3. **Lets the match reach the fan** through optional voice, saved-team haptics, and a restrained visual response when an eligible goal lands.
4. **Makes the moment social** through share cards, Challenges, saved teams, follows, receipts, and Share on X for supported calls.
5. **Keeps money near proof** by opening native devnet SOL pools only for supported team-stat settlement rules.

The name is a small nod to the Dutch word for a female goat and football's G.O.A.T. shorthand (Greatest of All Time). The public promise is more important: **Geit knows the game is happening.**

## What A Fan Can Do Today

| Surface | Fan experience | Source |
| --- | --- | --- |
| **Pulse** | Pick a live or upcoming fixture, see the score, match phase, clock, momentum, story, and the next useful action. | TxLINE |
| **Live moments** | Follow goals, cards, substitutions, penalties, VAR when sent, injuries, corners, shots, and pressure events. | TxLINE |
| **Matchday feedback** | Turn on the Voice button for concise updates or Matchday Haptics for a subtle saved-team goal pulse on a compatible device. | Geit |
| **Share** | Export a moment card through native sharing, copy, or PNG; use Share on X for a backed call or receipt. | Geit |
| **SCOUT** | Find a story, inspect its quote context and proof tier, open a supported pool, or send a Challenge. | Geit |
| **History** | Open a Highlight recap after a finished match and replay the most meaningful verified checkpoint first. | Geit |
| **My Edge** | Return to saved teams, followed players, alerts, positions, receipts, devnet funding, and recent activity. | Geit |
| **PWA** | Install Geit for an app-like matchday surface with cached match state and wallet handoff. | Geit |

### The live moment boundary

Geit can resolve players from event and lineup data when TxLINE provides a reliable mapping. That makes a scorer, card, or substitution more human in Pulse and sharing. It does **not** make player-stat pool settlement supported.

When a player name is unavailable, Geit says what can be known safely: for example, "Goal for France" rather than exposing a raw player identifier or inventing a name.

The same normalized, source-backed moment will drive the timeline, factual story, Highlight recap, haptic eligibility, visual response, and exported card, so the social surface cannot drift away from the match record. [Read the live-moment and story rules.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L350-L378)

## What Makes The Experience Different

The claim is not that Geit invented live football data. The distinction is how the data is used:

- **Match-first instead of market-first:** the fixture, story, and fan context lead; the pool is an optional action.
- **Moments instead of dashboards:** a goal, card, penalty, VAR review, or pressure sequence is presented as a readable event, not a row in a noisy feed.
- **Proof near the decision:** proof language appears near pool detail and settlement, rather than being used as a vague brand claim over every live card.
- **Social before speculation:** a user can share or challenge a friend even when a market is not proof-supported.
- **Mobile companion behavior:** clear state, large actions, offline-aware copy, app install, and a flow that stays useful while someone is watching the match.

This product will use the emotional part of football without fabricating it: it will let a late goal, card, penalty, VAR check, or pressure run earn attention from verified activity, then leave the fan free to share, challenge, turn on feedback, or simply keep watching. [Read the consumer state model.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L463-L472)

## Trust Without Pretending

Geit has three public labels. They prevent the interface from making a stronger promise than the current data or contract path can support.

| Label | What a fan can do | What it does not mean |
| --- | --- | --- |
| **Proof-supported pool** | Place a native devnet SOL test position on a supported team-stat rule. | Not every outcome or player market has the same proof path. |
| **Demo challenge** | Preview and share a fan call with another person. | It is not an open wager and does not imply settlement support. |
| **Watch-only moment** | Follow, share, or revisit a verified match event. | It is not an input to pool settlement. |
| **Player-attributed moment** | See a player name for a goal, card, or substitution when lineup resolution works. | It is not player-stat betting or player-stat proof. |

### Devnet pool reality

Geit currently uses native **devnet SOL** for test positions. USDC values are display-only estimates. This is a demonstration environment, not a real-money product.

For a supported pool, the user connects a Solana wallet, funds devnet SOL from Profile, selects a side, signs a transaction, and can share a receipt. A keeper-assisted flow later submits a TxLINE-backed proof to the on-chain programs; users claim a payout after settlement or a refund if the authority cancels an unsettled pool.

Geit does not claim fully automatic, permissionless settlement. The current operational settlement path is keeper-assisted and intentionally documented in [the proof and settlement flow](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L410-L443).

## TxLINE: The Matchday Data Spine

TxLINE provides the live and verifiable data that makes Geit more than a styled fixture list:

| TxLINE capability | How Geit uses it |
| --- | --- |
| Fixture snapshots | Build launch-coverage discovery, schedules, teams, and match selection. |
| Score snapshots and history | Build durable match state, replay timelines, lineups, team stats, and moments. |
| Score SSE | Deliver immediate match updates into Pulse before the durable store catches up. |
| Odds snapshots, updates, and SSE | Supply StablePrice context and movement for SCOUT trends. |
| Score stat validation | Verify supported team-stat settlement predicates. |
| Fixture validation | Add validation metadata where it is required for audit and proof context. |

The client never receives a TxLINE API token. Authentication, token activation, provider requests, and proof retrieval happen server-side. [Read the TxLINE integration and endpoint inventory.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L149-L202)

## Architecture At A Glance

```mermaid
flowchart LR
  TX[TxLINE fixture, score, odds, and proof APIs]
  ING[Geit server-side ingestion]
  HOT[Node live gateway]
  DB[(Supabase)]
  API[Geit DB-backed API routes]
  WEB[Geit PWA]
  ORACLE[pitch_oracle]
  POOL[pitch_scout pool PDA]
  WALLET[Fan wallet]

  TX --> ING
  TX --> HOT
  ING --> DB
  HOT --> WEB
  HOT -. useful writes .-> DB
  DB --> API
  API --> WEB
  TX --> ORACLE
  ORACLE --> POOL
  WALLET --> POOL
  POOL --> WALLET
```

### Data delivery in practice

1. TxLINE fixture, score, and odds data is fetched and normalized server-side.
2. Useful normalized state is stored in Supabase as fixtures, warm snapshots, live moments, and odds snapshots.
3. The Node live gateway multiplexes TxLINE score and odds SSE into a single browser stream.
4. The PWA applies `ready` live updates immediately, then receives DB revalidation through Supabase feed updates.
5. If the stream is empty, pending, or fails quality checks, the UI reads the latest useful durable snapshot instead of faking activity.
6. Supported settlement candidates use TxLINE validation proof data through `pitch_oracle` before `pitch_scout` writes a result.

Read [the complete architecture document](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L59-L131) for the end-to-end runtime flow, then [the durable-store and revalidation design](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L290-L317) for the data path that protects the experience when a live request is quiet.

## Match State Is Not Just A Clock

Football does not always end at 90 minutes. Geit uses TxLINE warm status codes, not a minute heuristic alone, to distinguish:

- First half, half time, and second half.
- Stoppage time such as `90+3'`.
- Extra-time states, including the break between extra-time halves.
- Penalty shootouts.
- Full time, full time after extra time, and full time after penalties.

This matters for fan clarity and pool safety. A match that reaches 90 minutes but enters extra time remains active; Geit keeps settlement copy at "Awaiting final whistle" until a final status and supported proof path exist. [Read the match-state and finality rules.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L327-L346)

## The Match Can Talk Back

### Opt-in feedback that stays on the fan's side

The fixed live strip includes an optional **Voice (TTS)** button for short fan-facing updates. When a supporter turns it on on a compatible browser, this product will read concise match, score, odds, and eligible moment updates aloud. It will stay quiet for connection changes, technical stream states, warm-up messages, VAR checks, substitutions, and injury pauses, because a companion that talks at every packet becomes a distraction rather than part of the match.

**Matchday Haptics** has its own button in My Activity. A supporter can choose to enable or mute it; when it is on and browser vibration is supported, this product will give one subtle pulse for a saved team's confirmed goal or scored penalty. The live companion pairs that pulse with a restrained visual goal response, so the phone can feel present at the match without turning every event into noise. It is a saved-team preference, not a generic alert blast, and it does not promise device vibration where the browser or operating system cannot provide it. [Read the precise feedback rules and guardrails.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L540-L552)

### A social loop built around an actual match moment

Geit will not ask a fan to manufacture content. A fan can turn a real match moment into a card with the teams, minute, score swing, factual story, decision context where relevant, and `Geit • TxLINE Verified` watermark. The France vs England example above shows the intended emotional format: one clear line about the swing, the score that gives it meaning, and the call a fan may want to make. Live-moment cards use native device sharing when available, then fall back to copying the post or downloading the PNG. A backed SCOUT call or position receipt also offers an explicit **Share on X** action, so a supporter can take a committed call to the group chat or timeline without losing the proof context.

Demo challenges will keep the social conversation separate from money: a fan can send a view on the match without implying that every argument is a settleable wager. That is the emotional hook in practical terms: this product will make a match feel shared while keeping the facts, the proof boundary, and the optional pool action clear. [Read the social, sharing, and Challenge boundaries.](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md#L540-L552)

## Design Principles

1. **The match leads.** A fan opens Pulse for the story, not a wall of charts.
2. **A status code beats a clock guess.** Extra time and penalties must remain legible and active until the final TxLINE state arrives.
3. **Truthful data is better than busy data.** Empty or quiet feeds produce an honest preparation or snapshot state, never fake scores or odds.
4. **Proof is specific.** Team-stat proof support does not become a blanket claim over player data or every market.
5. **The share is part of this product.** A moment will be worth sending before it is worth monetizing.
6. **Mobile gets one clear next action.** This product will guide a fan to follow the moment, open the pool, fund in Profile, or share the call.

## Current Scope And Growth Path

### In scope now

- Launch coverage supported by the configured data pipeline.
- Live and historical match context.
- Team and player-attributed social moments where event data supports them.
- Proof-supported single-stat team pools on Solana devnet.
- Challenges, shares, receipts, and mobile PWA workflows.

### Deliberately out of scope now

- Universal league coverage.
- Player-stat pools or player-stat settlement.
- Mainnet money movement.
- Fully automatic or permissionless settlement operations.

### What must be earned next

1. Stable launch-coverage ingestion and live-moment persistence over real match windows.
2. Stronger operational monitoring and replay completeness.
3. Additional proof-supported settlement rules only after verification.
4. A separate mainnet, liquidity, legal, and security programme before any real-money release.

## Demo Access

The current walkthrough is in the [Geit demo folder](https://drive.google.com/drive/folders/1L4UaIdwyEavNdXL0tQoBcQ-DSRZRSPFV?usp=drive_link). Before submitting, set it to “Anyone with the link.” A direct video URL will provide a better one-click judge experience when available.

## Repository Guide

| Path | Purpose |
| --- | --- |
| `programs/pitch_oracle/` | Anchor program that validates supported TxLINE score-stat proof material through CPI. |
| `programs/pitch_scout/` | Native devnet SOL pool program: positions, early exit, settlement, payout, and refund claims. |
| `scripts/` | TxLINE subscription, verification, SSE probes, and keeper-assisted settlement tooling. |
| `app/` | Geit PWA submodule, maintained at `A-calculus/pitch`. |
| `app/src/lib/feed/` | Cold/warm/hot/odds/history normalization and Supabase persistence. |
| `app/architectural-doc.md` | Detailed product, data, proof, and runtime design in the [app repository](https://github.com/A-calculus/pitch/blob/main/architectural-doc.md). |

### Clone with the app submodule

```bash
git clone --recurse-submodules https://github.com/A-calculus/geit.git
cd geit
```

For an existing clone:

```bash
git submodule update --init --recursive
```

## Run Locally

### Prerequisites

- Node.js and npm compatible with the app lockfile.
- A Solana devnet wallet for the test-pool flow.
- TxLINE server-side configuration for fixture, score, odds, and proof access.
- Supabase public/browser settings plus server-only service-role access for ingestion.
- Solana RPC and public program identifiers.

### PWA

```bash
cd app
npm install
npm run dev
```

Create an ignored `app/.env.local` before starting the app. Keep TxLINE tokens, Supabase service-role keys, settlement signer keypairs, and other secrets outside Git. Internal variable and on-chain program names may retain the historical `PITCH` label; public product copy uses Geit.

### Useful verification

```bash
cd app
npm run build
npm run test:e2e
```

From the repository root, run the Anchor regression suite:

```bash
npx ts-mocha -p ./tsconfig.json --timeout 10000 tests/scout-stabilization.ts
```


## Credits And Stack

| Layer | Current implementation |
| --- | --- |
| Fan application | Next.js App Router, React, TypeScript, PWA shell, Framer Motion, Recharts. |
| Live data | TxLINE authenticated fixture, score, odds, stream, historical, and validation endpoints. |
| Durable state | Supabase Postgres, feed updates, browser invalidation, and DB-backed API routes. |
| On-chain | Solana devnet, Anchor, `pitch_oracle`, `pitch_scout`, native SOL PDA custody. |
| Sharing | `html-to-image`, Web Share API, PNG, copy, and download fallbacks. |

Built for fans who want to feel the match as it unfolds, then decide what is worth sharing or backing with a settlement path they can inspect.
