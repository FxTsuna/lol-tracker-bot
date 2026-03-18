# Problem Solving Session: LoL Gap Tracker Bot — Technical Architecture

**Date:** 2026-03-12
**Problem Solver:** Fred
**Problem Category:** Software Architecture / System Design

---

## 🎯 PROBLEM DEFINITION

### Initial Problem Statement

How to design and build a Discord bot that automatically tracks League of Legends games for a group of friends, calculates a multi-criteria "gap score" between each player and their lane opponent, and identifies the MVP (best performer) and the most "gapped" player (worst performer) for social punishment in Discord.

### Refined Problem Statement

Design a TypeScript/Node.js Discord bot architecture that:
1. Maintains a pool of registered players (pseudo+tag via Discord command)
2. Polls Riot API (Match-v5) every ~2 minutes to detect completed 5-stack games (5 registered players on the same team)
3. Fetches match stats + timeline data to compute per-role gap scores across 6 prioritized metric themes (Lane, Teamfight, Vision, Modifiers, Errors, Outputs)
4. Implements a 3-tier metric system (MVP Core → Enhanced → Post-MVP) for incremental complexity
5. Outputs MVP award + Gap Award + Blame Graph to a Discord channel
6. Runs on Oracle Cloud Free Tier with PostgreSQL for persistence

### Problem Context

- **Source data**: Brainstorming session produced 56 ideas organized into 6 themes with 3 implementation tiers
- **API**: Riot Match-v5 (stats + timeline), League-v4 (peak elo), production API key already available
- **Stack**: TypeScript / Node.js / discord.js
- **Hosting**: Oracle Cloud Free Tier (always-free ARM instance)
- **Database**: PostgreSQL (player registry, match history, gap history)
- **Users**: Group of friends, anyone can register via Discord command (pseudo+tag)
- **Scope**: 5-stack games only (5 registered players on the same team in a match)
- **Polling**: Every 2 minutes, check last match IDs per registered player

### Success Criteria

- Bot automatically detects when 5 registered players complete a game together
- Gap scores are calculated correctly per role using Tier 1 (MVP Core) metrics
- MVP and Gap Award are posted to Discord within minutes of game end
- System runs reliably on free-tier infrastructure
- Architecture supports incremental addition of Tier 2 and Tier 3 metrics without refactoring
- Player registration is simple (Discord slash command with Riot ID)

---

## 🔍 DIAGNOSIS AND ROOT CAUSE ANALYSIS

### Problem Boundaries (Is/Is Not)

| Dimension | IS | IS NOT |
|---|---|---|
| **What** | Automated tracking + scoring bot | Web app, mobile app, dashboard |
| **Who** | Friend group, open pool via Discord registration | Public tool for all LoL players |
| **Where** | 5-stack games only (strict: 5 registered = 5 players) | SoloQ, partial FlexQ, ARAM, other modes |
| **When** | Post-game analysis (after match completes) | Real-time / live tracking during game |
| **Data** | Match-v5 stats + Timeline + League-v4 | Video replays, client data, third-party scraping |
| **Infra** | Oracle Cloud Free Tier, PostgreSQL | Paid infra, complex serverless, multi-region |
| **MVP Scope** | Tier 1 metrics (raw API stats) | Tier 3 metrics (Vision Impact, +/- Rating, Gap History) |

**Key patterns identified:**
1. Linear pipeline: Poll → Detect 5-stack → Fetch match data → Calculate gaps → Post to Discord
2. Bottleneck: 5-stack detection (cross-referencing match IDs across all registered players)
3. Real complexity: Scoring engine modularity (must support 3 tiers incrementally)
4. Strict 5-stack rule: exactly 5 registered players must be on the same team, no partial matches

### Root Cause Analysis

**Method: Five Whys (4 branches)**

| # | Root Cause | Impact |
|---|---|---|
| CR1 | Scoring engine not modular (hardcoded weights/formulas) | Impossible to iterate on metrics (Tier 2/3) without rewriting code |
| CR2 | No match ID cache/dedup | Duplicate API requests (same match fetched once per participant), wasted rate limit budget |
| CR3 | Polling state stored in memory only | State lost on crash → missed games or reprocessed matches |
| CR4 | No role mapping validation | Garbage gap scores if teamPosition is null/inconsistent → user trust destroyed |
| CR5 | No rate limit management strategy | API throttle → detection delayed for all players |

**Key insight:** The real complexity is NOT the infrastructure or Discord integration — it's the scoring engine modularity (CR1) and data pipeline reliability (CR2-CR5).

### Contributing Factors

- Timeline API returns large JSON (frame-by-frame positions) — heavy parsing
- 5-stack detection requires cross-referencing N players per poll cycle — O(N) complexity
- PostgreSQL on free tier = limited resources (CPU, RAM, storage)
- `teamPosition` field can be empty/inconsistent for customs, remakes, lane swaps
- Each new match needs 3+ API calls (match stats + timeline + ranks) — budget pressure

### System Dynamics

**Feedback loops identified:**

1. **Rate limit loop:** More registered players → more requests → throttle risk → slower detection
2. **Data fetch loop:** Match detected → fetch stats + timeline + ranks = 3+ API calls → budget consumed
3. **Scoring complexity loop:** More metrics (Tier 2/3) → more timeline parsing → increased latency
4. **Critical dependency:** If Riot API is down/slow, entire pipeline stalls. No fallback possible.

**Architectural implications from party discussion:**
- **Winston (Architect):** Scoring engine must be isolated module with role-specific GapCalculators injected via config. Pipeline state stored in PostgreSQL as source of truth — eliminates CR2 and CR3 with one design decision.
- **Amelia (Dev):** MVP simplification — `player_poll_state(puuid, last_match_id, last_checked_at)` table is sufficient. No state machine needed for MVP. Upgrade to full match tracking table later if reliability issues arise.
- **John (PM):** MVP filter — trust `teamPosition` (99% reliable for ranked), log-only on null. Skip Discord validation messages until V2.

**MVP vs V2 filter on root causes:**

| CR | MVP Approach | V2 Upgrade |
|---|---|---|
| CR1 (scoring modularity) | YES — non-negotiable, foundation | Add Tier 2/3 calculators |
| CR2 (match ID cache) | Simplified: `last_match_id` per player | Full `match_tracking` state machine |
| CR3 (persisted state) | Same solution as CR2 — `player_poll_state` table | Add error recovery, retry logic |
| CR4 (role validation) | Minimal: trust teamPosition, log if null | Discord message + full validation |
| CR5 (rate limiting) | Simple sleep between requests | Queue manager, adaptive backoff |

---

## 📊 ANALYSIS

### Force Field Analysis

**Driving Forces (Supporting Solution):**

| Force | Intensity |
|---|---|
| Riot API well-documented, production key already available | 🟢🟢🟢 Strong |
| Familiar stack (TypeScript/Node.js/discord.js) | 🟢🟢🟢 Strong |
| Oracle Cloud Free Tier generous (4 OCPU, 24GB RAM ARM) | 🟢🟢 Medium |
| PostgreSQL free on same instance | 🟢🟢 Medium |
| Complete brainstorming — 56 ideas prioritized, clear vision | 🟢🟢🟢 Strong |
| 3-tier system — MVP scoped, no feature creep | 🟢🟢 Medium |
| Social motivation — friend group waiting for the bot | 🟢🟢🟢 Strong |

**Restraining Forces (Blocking Solution):**

| Force | Intensity |
|---|---|
| Riot API rate limiting (100 req / 2 min) | 🔴🔴 Medium |
| Timeline JSON heavy parsing | 🔴 Low |
| Multi-role multi-criteria scoring complexity | 🔴🔴🔴 Strong |
| Free tier = no SLA, potential downtime | 🔴 Low |
| Solo maintainer (Fred only dev) | 🔴🔴 Medium |
| Riot may change/deprecate endpoints | 🔴 Low (rare) |

### Constraint Identification

| Constraint | Type | Real or Assumed? |
|---|---|---|
| 100 requests / 2 min (Riot rate limit) | Technical | ✅ Real — hard limit |
| Oracle Free Tier specs (4 OCPU, 24GB RAM) | Infra | ✅ Real but very generous |
| `teamPosition` sometimes null | Data | ✅ Real — rare in ranked |
| No Riot webhook (polling mandatory) | Technical | ✅ Real — API design |
| Strict 5-stack only | Business | ⚠️ Chosen — could evolve |
| Solo dev | Human | ✅ Real |
| Budget = 0€ | Financial | ✅ Real |

**Primary constraint:** Riot rate limit (100 req / 2 min). But API budget analysis shows ~12-17 req per 2-min cycle with 10 players — only 17% of budget used. Rate limit only becomes a real problem at ~50+ registered players.

### Key Insights

1. **Real bottleneck is scoring complexity**, not infra or API
2. **Rate limit is comfortable** for target scale — no aggressive optimization needed
3. **Solo dev = keep code simple**. No microservices, no premature abstractions
4. **Strongest constraints are human** (solo dev, 0€ budget), not technical
5. **Oracle Free Tier is overkill** for this use case — 4 OCPU / 24GB RAM for a polling bot is very generous

---

## 💡 SOLUTION GENERATION

### Methods Used

1. **Morphological Analysis** — Systematic exploration of architectural parameter combinations
2. **Lateral Thinking** — Challenge assumptions to find non-obvious approaches

### Generated Solutions

**Architecture: Modular Monolith**
- Single Node.js process, code organized in modules: `polling/`, `scoring/`, `discord/`, `db/`
- node-cron for polling schedule (~every 2 minutes)
- Config-driven scoring engine (JSON weights per role per criterion)
- Smart 5-stack detection with `player_poll_state` table + match ID dedup
- PostgreSQL only (no Redis needed at this scale)
- Discord embeds for rich output
- PM2 on Oracle Cloud VM for deployment (auto-restart, logs)

**Scoring Pipeline (pure functions):**
```
RawStats → NormalizedStats → RoleMetrics → GapScores → Rankings → Output
```
Each stage is a pure function (input → output), testable independently. Tier 2/3 metrics inject at RoleMetrics stage without touching other stages.

**MVP without Timeline API (key discovery):**
9 of 14 Tier 1 criteria are available from match stats alone — no timeline parsing needed for MVP.

| Criteria (MVP - match stats only) | Source |
|---|---|
| CS diff | Match stats |
| Gold diff | Match stats |
| Tourelles/Plates | Match stats |
| Perdre tourelle 1er | Match stats (firstTowerKill) |
| Kill participation | Match stats |
| Damage share | Match stats (calculable) |
| Vision Score | Match stats |
| Peak Elo | League-v4 |
| XP diff | Match stats |

**Tier 1.5 (add timeline — first upgrade after MVP):**
| Criteria | Source |
|---|---|
| Solo kills | Timeline (kill events without allied assist) |
| Mourir 1er en TF | Timeline (first death in kill cluster) |
| Objectifs sécurisés | Timeline (objective events) |
| Deaths solo | Timeline (isolated kill events) |
| Mourir avec summs up | Timeline (summoner spell events) |

**MVP Pipeline:** Poll (match IDs) → Fetch (match stats) → Fetch (league/rank) → Score (9 criteria) → Post Discord
- 2 API calls per match instead of 3 (no timeline fetch)

### Creative Alternatives

**Polling all players vs round-robin:** Considered polling 1-2 players per cycle to save API budget. Rejected — 10 requests per cycle is only 10% of budget, not worth the detection latency risk.

**Tier 0 without timeline:** Lateral thinking revealed that 9/14 MVP criteria don't need timeline data. Decision: ship MVP with match stats only, add timeline as Tier 1.5 upgrade. Reduces API calls, parsing complexity, and time to first delivery.

---

## ⚖️ SOLUTION EVALUATION

### Evaluation Criteria

| Criterion | Weight | Description |
|---|---|---|
| Simplicity | 30% | Solo dev must understand and maintain everything |
| Effectiveness | 25% | Solves root causes CR1-CR5 |
| Cost | 20% | Stays within 0€ budget |
| Extensibility | 15% | Supports Tier 1.5 → 2 → 3 without refactoring |
| Time to ship | 10% | Speed to functional bot |

### Solution Analysis

| Criterion | Score /5 | Justification |
|---|---|---|
| Simplicity | 5/5 | Modular monolith, 1 process, no Redis/Docker/microservices |
| Effectiveness | 4/5 | Solves CR1 (config-driven scoring), CR2+CR3 (DB state), CR5 (comfortable API budget). CR4 minimal. |
| Cost | 5/5 | Oracle Free Tier + PostgreSQL on same VM + PM2. Zero spend. |
| Extensibility | 4/5 | Pure function pipeline → inject Tier 1.5/2/3 at RoleMetrics stage. JSON config for weights. |
| Time to ship | 5/5 | MVP without timeline = 9 criteria from match stats only. Less code = faster to prod. |

**Weighted score: 4.7 / 5**

**Open design questions for implementation:**
1. JSON config structure for role weights — readability and maintainability
2. Gap normalization approach — raw difference, percentage, or z-score
3. Final ranking aggregation — how to combine 9 gap scores into single MVP / Gap Award ranking

### Recommended Solution

**Modular monolith TypeScript with config-driven scoring pipeline, deployed on Oracle Cloud Free Tier with PM2 and PostgreSQL.**

| Component | Choice |
|---|---|
| Runtime | Node.js + TypeScript |
| Bot framework | discord.js |
| Polling | node-cron, ~2 min cycle |
| Database | PostgreSQL (player registry, poll state, match results) |
| Scoring | Pure function pipeline, JSON config weights per role |
| Output | Discord embeds (MVP + Gap Award) |
| Deploy | PM2 on Oracle Cloud ARM VM |
| MVP scope | 9 criteria (match stats only), timeline in Tier 1.5 |

### Rationale

This architecture scores 4.7/5 thanks to its simplicity (solo dev friendly), zero cost, and extensibility via the scoring pipeline. Skipping the timeline API for MVP drastically reduces first delivery complexity while retaining 9 meaningful criteria. The config-driven scoring engine (addressing CR1) is the only non-trivial architectural decision — everything else is standard engineering. The pipeline pattern (RawStats → NormalizedStats → RoleMetrics → GapScores → Rankings → Output) ensures Tier 1.5/2/3 metrics can be added at the RoleMetrics stage without touching other components.

### Detailed Design Decisions (Party Mode)

**Project Structure:**
```
src/
├── config/          # JSON weights, env vars, constants
├── db/              # PostgreSQL client, migrations, queries
├── polling/         # Cron job, match ID detection, 5-stack check
├── riot/            # API client (match-v5, league-v4), rate limit helper
├── scoring/         # Pipeline: normalize → metrics → gap → rank
│   ├── pipeline.ts
│   ├── normalize.ts
│   ├── metrics/
│   ├── gap.ts
│   └── rank.ts
├── discord/         # Bot setup, commands, embed builders
├── types/           # Shared TypeScript interfaces
└── index.ts
```

**Core TypeScript Interfaces:**
- `RawMatchData` — raw Riot API response (participants + teams)
- `PlayerPair` — matched player + opponent + rank info
- `RoleMetrics` — role + criteria map (criterion → normalized value)
- `GapScore` — pair + metrics + totalGap + breakdown per criterion
- `MatchResult` — matchId + mvp + gapAward + allGaps array

**Design Question Resolutions:**

1. **Config JSON structure:** Weights per role per criterion with normalization method.
```json
{
  "TOP": {
    "csDiff": { "weight": 0.15, "normalize": "diff" },
    "goldDiff": { "weight": 0.20, "normalize": "diff" },
    ...
  }
}
```
Sum of weights = 1.0 per role. Tweakable without code changes.

2. **Normalization:** Relative percentage `(player - opponent) / max(player, opponent)` for MVP. Puts all criteria on comparable 0-1 scale. No external data dependency. Upgrade to z-score in V2 when historical data available.

3. **Final aggregation:** Weighted sum of normalized criteria per player pair. MVP = `Math.max(totalGap)`, Gap Award = `Math.min(totalGap)`.

---

## 🚀 IMPLEMENTATION PLAN

### Implementation Approach

**Strategy: Phased rollout** — deliver in functional increments, each phase testable independently.

Linear dependency chain: Phase 0 → 1 → 2 → 3 → 4 → 5

### Action Steps

**Phase 0 — Foundations**
- [ ] Init TypeScript project (tsconfig, eslint, package.json, folder structure)
- [ ] Setup PostgreSQL schema: `players`, `player_poll_state`
- [ ] Build Riot API client module (`riot/`): wrapper match-v5 + league-v4 with simple rate limit (sleep)
- [ ] Configure environment variables: RIOT_API_KEY, DISCORD_TOKEN, DATABASE_URL, POLL_INTERVAL

**Phase 1 — Discord Bot + Registration**
- [ ] Discord bot base setup (connection, slash commands)
- [ ] `/register <riotId#tag>` — fetch PUUID via Riot API → insert into `players`
- [ ] `/unregister` — remove player from pool
- [ ] `/players` — list registered players
- [ ] Table: `players(id, discord_id, riot_id, puuid, created_at)`

**Phase 2 — Polling + 5-Stack Detection**
- [ ] Cron job (node-cron, every 2 min)
- [ ] Per player: fetch latest match IDs via match-v5
- [ ] Compare: new match ID vs `player_poll_state.last_match_id`
- [ ] 5-stack detection: new match → fetch details → check if 5 registered players on same team
- [ ] Dedup: skip already-processed matches
- [ ] Table: `player_poll_state(puuid, last_match_id, last_checked_at)`

**Phase 3 — Scoring Pipeline (9 criteria)**
- [ ] `normalize.ts` — extract PlayerPairs (player + opponent same role)
- [ ] `metrics/` — calculate 9 criteria per pair (CS diff, Gold diff, KP, Damage share, Vision Score, Turrets/Plates, First tower, XP diff, Peak Elo)
- [ ] `gap.ts` — relative normalization + weighted sum per role (JSON config)
- [ ] `rank.ts` — find MVP (max gap) and Gap Award (min gap)
- [ ] `config/weights.json` — weight file per role

**Phase 4 — Discord Output**
- [ ] MVP embed (green): player, role, gap score, top 3 dominant criteria
- [ ] Gap Award embed (red): player, role, gap score, top 3 gapped criteria
- [ ] Recap embed: table of 5 players with gap scores
- [ ] `/setchannel` — configure output channel

**Phase 5 — Deployment**
- [ ] Setup Oracle Cloud ARM VM (Free Tier), install Node.js + PostgreSQL
- [ ] PM2 setup: `pm2 start`, `pm2 save`, `pm2 startup`
- [ ] Production env vars
- [ ] Live test: play a 5-stack game and verify results

### Timeline and Milestones

| Phase | Milestone |
|---|---|
| Phase 0 | Project bootstrapped, DB schema created, Riot API client works |
| Phase 1 | Bot online in Discord, players can register/unregister |
| Phase 2 | Bot detects 5-stack games automatically |
| Phase 3 | Scoring pipeline produces MVP + Gap Award from match data |
| Phase 4 | Full MVP: detect → score → post results to Discord |
| Phase 5 | Bot live 24/7 on Oracle Cloud |

### Resource Requirements

**Dependencies (npm):**
- `discord.js` — Discord bot framework
- `node-cron` — polling scheduler
- `pg` or `postgres` — PostgreSQL client
- `dotenv` — environment variables
- `typescript`, `tsx` — dev tooling

**Infrastructure:**
- Oracle Cloud Free Tier ARM instance (4 OCPU, 24GB RAM)
- PostgreSQL on same VM
- PM2 process manager
- Riot API production key (already available)
- Discord bot token + application

### Responsible Parties

- **Fred** — Solo developer, all phases
- **Claude** — Architecture guidance, code assistance, pair programming

---

## 📈 MONITORING AND VALIDATION

### Success Metrics

| Metric | Target | How to Measure |
|---|---|---|
| 5-stack detection rate | 100% of 5-stack games detected | Manual comparison: game played vs game posted |
| Detection → Discord post latency | < 5 min after game end | Game end timestamp vs Discord message timestamp |
| Bot uptime | > 99% (~7h max downtime/month) | PM2 logs + Oracle Cloud monitoring |
| Gap score consistency | No absurd values (NaN, Infinity, extremes) | Output validation before Discord post |
| Riot API error rate | < 1% failed requests | Log response status codes |

### Validation Plan

| Phase | Validation Test |
|---|---|
| Phase 0 | Riot API client returns valid data for a known PUUID |
| Phase 1 | `/register` creates player, `/players` lists it, `/unregister` removes it |
| Phase 2 | Play a 5-stack game → bot logs "5-stack detected" in console |
| Phase 3 | Pass mocked match data through pipeline → verify scores are coherent |
| Phase 4 | Real 5-stack game → embed posted to Discord with correct MVP + Gap Award |
| Phase 5 | Reboot VM → bot auto-restarts via PM2, resumes polling from DB state |

**Critical test:** After Phase 4, play **3 real 5-stack games** and manually verify:
- Roles correctly matched (player vs lane opponent)
- Criteria values match stats shown in LoL client
- MVP and Gap Award "make sense" to the players who played

### Risk Mitigation

| Risk | Probability | Impact | Mitigation |
|---|---|---|---|
| Riot API down/maintenance | Low | Medium | Log error, retry next cycle. No crash. |
| Oracle Free Tier instance reboot | Low | Medium | PM2 startup = auto-restart. State in DB = no loss. |
| Rate limit hit | Very low | Medium | Budget at 17% — wide margin. If hit, sleep and retry. |
| Match with null teamPosition | Rare | Low | Log warning, skip match silently |
| Unbalanced scoring weights | Medium | Medium | JSON config editable without redeploy. Adjust after player feedback. |
| PostgreSQL disk full | Very low | High | Monitor disk space. Purge old data if needed. |
| Discord API rate limit | Very low | Low | 1-2 messages per game, far from Discord limits |

### Adjustment Triggers

| Signal | Action |
|---|---|
| MVP/Gap Award never matches player perception | Review weights in `weights.json`, test different normalizations |
| Bot regularly misses games | Upgrade from `last_match_id` to `match_tracking` table with statuses |
| > 30 players registered + detection latency increases | Implement batch polling + smart caching |
| Players ask for more details | Add Blame Graph (Tier 2) as priority |
| Players complain gap is "unfair" | Accelerate Tier 1.5 (timeline) for contextual criteria |

---

## 📝 LESSONS LEARNED

### Key Learnings

*Skipped — will be captured after implementation.*

### What Worked

*Skipped — will be captured after implementation.*

### What to Avoid

*Skipped — will be captured after implementation.*

---

_Generated using BMAD Creative Intelligence Suite - Problem Solving Workflow_
