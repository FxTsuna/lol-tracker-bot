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

## Déploiement

Oracle Cloud Free Tier + PM2 : `docs/DEPLOY.md`. Le schéma SQL s'applique tout seul au démarrage.
Design d'origine : `_bmad-output/problem-solution-2026-03-12.md`.
