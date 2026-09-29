# CLAUDE.md

Discord bot (TypeScript ESM, Node ≥ 20) qui détecte les parties LoL en 5-stack d'un pool de joueurs enregistrés, score chaque joueur contre son vis-à-vis de lane (9 critères pondérés par rôle) et poste recap + MVP + Gap Award dans un salon Discord.

## Commandes

```powershell
npm run dev         # tsx watch (nécessite .env + PostgreSQL, cf. docker-compose.dev.yml)
npm test            # vitest (pg-mem pour la DB — aucun postgres requis)
npm run typecheck   # tsc strict --noEmit
npm run lint        # eslint src tests scripts
npm run build       # tsc → dist/
npx tsx scripts/smoke-riot.ts "Pseudo#TAG"   # smoke test clé Riot
```

## Conventions

- ESM NodeNext : les imports relatifs portent l'extension `.js` (`./foo.js` pour `foo.ts`).
- Textes Discord visibles par les utilisateurs en **français** ; code, commentaires et logs en anglais.
- I/O injecté partout (riot/store/logger en paramètres) : toute la logique se teste avec des fakes, sans réseau ni vraie DB.
- TDD : test rouge d'abord pour tout changement de comportement.

## Architecture

```
src/index.ts          # wiring env → db → riot → discord → poller → cron, shutdown
src/config/           # env (validation), constants (queues, clés), weights (parse + somme=1)
src/riot/client.ts    # file sérialisée + espacement 1300 ms, retry 429, timeout AbortSignal
src/db/               # schema idempotent appliqué au boot ; players, pollState, matches, config
src/polling/          # Poller (cycle complet) + scheduler node-cron avec overlap guard
src/scoring/          # pipeline pur : extractPairs → scorePair → rankGaps
src/discord/          # bot (slash commands), commands (handlers purs), embeds, output
```

## Invariants à ne pas casser

- **Watermark** : `last_match_id` par joueur n'avance que quand tous les candidats surfacés sont
  en état terminal (`processed_matches`) ; un échec transitoire re-dérive le match au cycle suivant.
  Premier poll d'un joueur = baseline, jamais de traitement d'historique.
- **At-least-once** : on poste sur Discord AVANT `markMatchProcessed` — un crash entre les deux
  peut dupliquer un post, jamais en perdre un.
- **Contrat soft-fail de l'output** : salon inutilisable (10003/50001/50013) = warn + résultat
  consommé ; erreur transport = throw → retry. `/setchannel` sonde le salon par un envoi réel
  avant de sauvegarder.
- **Candidats retenus** tant qu'aucun salon n'est configuré (watermarks gelés).
- **Poids** : somme = 1.0 par rôle, validée au chargement ; `config/weights.json` éditable à chaud
  (restart suffit, pas de rebuild). Nouveau critère = extracteur dans `scoring/metrics.ts` + entrée
  weights, rien d'autre à toucher.
- **Riot** : tous les appels passent par la file du `RiotClient` (rate limit 100 req/2 min).

# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.