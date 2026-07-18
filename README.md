# LoL Tracker Bot

[![CI](https://github.com/FxTsuna/lol-tracker-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/FxTsuna/lol-tracker-bot/actions/workflows/ci.yml)

Bot Discord qui track les parties **5-stack** d'un groupe d'amis sur League of Legends, calcule le **gap** de chaque joueur contre son vis-à-vis de lane (9 critères pondérés par rôle), puis poste le **MVP** 🏆 et le **Gap Award** 💀 dans un salon Discord.

## Fonctionnement

1. Les joueurs s'enregistrent avec `/register Pseudo#TAG`.
2. Toutes les 2 minutes, le bot interroge l'API Riot (match-v5) pour détecter les nouvelles parties.
3. Quand une partie contient **exactement 5 joueurs enregistrés dans la même équipe** (flex, normal, clash), il la score :
   - chaque joueur est comparé à l'adversaire du même rôle (`teamPosition`) ;
   - 9 critères : CS, or, XP, tourelles/plates, première tourelle, kill participation, part des dégâts, score de vision, elo solo queue (modulateur) ;
   - normalisation relative `(joueur − adversaire) / max(joueur, adversaire)` puis somme pondérée par rôle (`config/weights.json`).
4. Résultats postés dans le salon configuré via `/setchannel` : recap d'équipe + MVP + Gap Award.

## Commandes Discord

| Commande | Effet |
|---|---|
| `/register riot_id:<Pseudo#TAG>` | Rejoindre le pool de tracking |
| `/unregister` | Quitter le pool |
| `/players` | Lister les joueurs du pool |
| `/setchannel` | Choisir le salon des résultats (admin) — le bot y poste une confirmation pour vérifier ses permissions |

## Développement local

Prérequis : Node.js ≥ 20, Docker (ou un PostgreSQL local).

```powershell
npm install
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL local
Copy-Item .env.example .env                      # puis remplir les tokens
npm run dev
```

Vérifier la clé Riot : `npx tsx scripts/smoke-riot.ts "TonPseudo#TAG"`

Tests et qualité :

```powershell
npm test            # vitest
npm run typecheck   # tsc strict
npm run lint        # eslint
npm run build       # compile vers dist/
```

## Configuration

Variables d'environnement : voir `.env.example`. Les poids du scoring sont dans `config/weights.json` (la somme des poids par rôle doit faire 1.0) — modifiables sans recompiler, un restart suffit.

## Déploiement

Guide complet Oracle Cloud Free Tier + PM2 : [docs/DEPLOY.md](docs/DEPLOY.md).

## Clés d'API

- **Discord** : https://discord.com/developers/applications (activer le bot, l'inviter avec les scopes `bot` + `applications.commands` et les permissions Voir les salons, Envoyer des messages, Intégrer des liens)
- **Riot Games** : https://developer.riotgames.com

## Architecture

Conception détaillée : `_bmad-output/problem-solution-2026-03-12.md` (architecture + plan de phases) et `_bmad-output/brainstorming/brainstorm-gap-criteria.md` (critères par rôle, tiers 1/2/3).

Pipeline de scoring (fonctions pures, extensible aux critères Tier 1.5/2/3 sans refactor) :

```
RiotMatch → extractPairs → scorePair (poids JSON) → rankGaps → MatchResult → embeds Discord
```
