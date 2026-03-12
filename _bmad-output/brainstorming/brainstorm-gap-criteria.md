---
stepsCompleted: [1, 2a, 3, 4]
session_topic: "Critères de gap entre un joueur et son opposant direct en LoL"
session_goals: "Définir les critères mesurables de gap par rôle"
selected_approach: "AI-Recommended (Mind Mapping → Analyse Morphologique → SCAMPER)"
techniques_used: [Mind Mapping, Analyse Morphologique, SCAMPER]
ideas_generated: 56
scamper_status: "complete"
session_active: false
workflow_completed: true
tech_stack: "TypeScript (Node.js) avec discord.js"
---

# Brainstorm — Critères de Gap LoL Tracker Bot

## Concept

Bot Discord qui track des joueurs LoL, analyse le "gap" entre chaque joueur et son opposant direct via des critères multiples, identifie le joueur le plus "gapé" de l'équipe, et déclenche des interactions Discord (mute, etc.)

## Critères Universels (tous rôles)

- Gold diff
- XP / Level diff
- KDA comparé
- Kill participation %
- Vision score (poids variable selon le rôle, fort pour support)
- Damage share %
- Damage / Gold efficiency
- Damage / min
- Peak Elo SoloQ (saison en cours) — sert de multiplicateur/atténuateur du gap

## Critères par rôle

### TOP
- CS diff
- Solo kills
- Tourelles / Plates prises
- Damage taken (si build tank, conditionné au stuff)
- Roaming impact (TP plays)

### JUNGLE
- Farm diff (camps)
- Objectifs sécurisés (Drake, Herald, Baron)
- Gank effectiveness (ganks résultant en kills)
- Counter-jungle (camps volés)
- Roaming impact

### MID
- CS diff
- Solo kills
- Tourelles / Plates prises
- Roaming impact (kills/assists hors mid)

### ADC
- CS diff
- Damage / Gold (critique)
- Damage / min (critique)
- Tourelles / Plates prises

### SUPPORT
- Vision score (poids fort)
- Kill participation (critique)
- Heal / Shield donné
- Roaming impact

## Critères négatifs (tous rôles)

- Deaths solo (mourir seul, hors teamfight)
- Mourir avec Flash / Ult up
- Mourir en premier en teamfight (sauf si tank/engage)
- Perdre sa tourelle en premier vs opposant
- Objectif perdu non contesté (surtout jungle)

## Critères Teamfight (mesurables)

- Damage share en teamfight (% dégâts équipe pendant un fight vs opposant)
- Multi-kills (Double, Triple, Quadra, Penta)
- Kill participation en teamfight
- Damage taken en teamfight (pour tanks/bruisers)
- Mourir en premier (négatif, sauf engage)

## Détection teamfight

Regrouper kills/deaths dans un court intervalle (ex: 3+ kills en 15sec dans une zone proche) via les données timeline de l'API Match-v5.

## Par phase de jeu

- **Laning (pré-14min)** — CS diff, solo kills, plates, deaths solo, vision
- **Mid Game (14-25min)** — Teamfight contribution, objectifs, roaming
- **Late Game (25min+)** — Mêmes critères, poids plus fort (erreurs late = plus punitives)

## Matrice complète Critère × Rôle

| Critère | TOP | JGL | MID | ADC | SUP |
|---|---|---|---|---|---|
| Gold diff | ✅ | ✅ | ✅ | ✅ | ✅ |
| XP/Level diff | ✅ | ✅ | ✅ | ✅ | ✅ |
| KDA | ✅ | ✅ | ✅ | ✅ | ✅ |
| Kill participation | ✅ | ✅ | ✅ | ✅ | ✅ |
| Vision score | ✅ | ✅ | ✅ | ✅ | ✅ (poids fort) |
| CS diff | ✅ | ✅ (camps) | ✅ | ✅ | ❌ |
| Damage share | ✅ | ✅ | ✅ | ✅ (critique) | ❌ |
| Damage/Gold | ✅ | ✅ | ✅ | ✅ (critique) | ⚠️ |
| Damage/min | ✅ | ✅ | ✅ | ✅ (critique) | ❌ |
| Solo kills | ✅ | ❌ | ✅ | ❌ | ❌ |
| Tourelles/Plates | ✅ | ❌ | ✅ | ✅ | ❌ |
| Objectifs (Drake/Baron/Herald) | ⚠️ | ✅ (critique) | ⚠️ | ❌ | ❌ |
| Gank effectiveness | ❌ | ✅ (critique) | ❌ | ❌ | ❌ |
| Counter-jungle | ❌ | ✅ | ❌ | ❌ | ❌ |
| Roaming impact | ⚠️ (TP) | ✅ | ✅ | ❌ | ✅ |
| Heal/Shield donné | ❌ | ❌ | ❌ | ❌ | ✅ |
| Damage taken | Si tank | Si tank | ❌ | ❌ | ❌ |
| Deaths solo | ✅ | ✅ | ✅ | ✅ | ✅ |
| Mourir avec summs up | ✅ | ✅ | ✅ | ✅ | ✅ |
| Mourir 1er en TF | ✅ (sauf engage) | ✅ | ✅ | ✅ (critique) | ⚠️ |
| Perdre tourelle 1er | ✅ | ❌ | ✅ | ✅ | ❌ |
| Objectif perdu non contesté | ⚠️ | ✅ | ⚠️ | ❌ | ❌ |
| Peak Elo SoloQ | ✅ | ✅ | ✅ | ✅ | ✅ |

## Decisions prises

- CC appliqué : supprimé (trop dépendant du champion, pas du skill)
- Damage taken : conditionné au type de champion/stuff (build tank = actif)
- Botlane : ADC et SUP évalués indépendamment contre leur opposant direct
- Solo carry teamfight : remplacé par des métriques mesurables (damage share, multi-kills, etc.)

## Phase SCAMPER — Résultats

### Substitute (Remplacer)
| # | Idée | Remplace |
|---|---|---|
| S1 | **KDA contextualisé** — pondérer kills/assists/deaths par contexte (1v1 vs teamfight, sacrifice play vs death gratuite) | KDA brut |
| S2 | **CS efficiency** — % de CS disponibles pris dans sa zone (lane + jungle proche) au lieu du CS diff brut | CS diff brut |
| S3 | **Vision Impact** — qualité de la vision (wards révélatrices, vision-to-kill, denial impact, control ward uptime) au lieu du vision score passif | Vision Score |

### Combine (Combiner)
| # | Idée | Composants |
|---|---|---|
| C1 | **Pressure Score** — score composite de pression de lane | Gold diff + Plates + Tourelle 1er + CS efficiency |
| C2 | **Teamfight Rating** — note composite teamfight | Damage share TF + Kill participation TF + Multi-kills - Mourir 1er TF |
| C4 | **Resource Efficiency** — ratio d'efficacité unique | Damage/Gold + Damage/min |

### Adapt (Adapter)
| # | Idée | Inspiré de |
|---|---|---|
| A1 | **+/- Rating** — diff de performance équipe quand le joueur est impliqué dans une action | Basketball/Hockey +/- |
| A2 | **Momentum Score** — découper la game en tranches de 5 min, scorer qui gagne chaque tranche vs opposant | Scoring round par round (boxe/MMA) |

### Modify (Modifier/Amplifier)
| # | Idée | Effet |
|---|---|---|
| M1 | **Multiplicateur temporel** — erreurs late game comptent 3x plus (death solo à 35min vs 5min) | Amplifie le poids des events late |
| M2 | **Peak Elo multiplicateur dynamique** — Diamond perd vs Gold = gap amplifié, Gold tient vs Diamond = gap atténué | Peak Elo devient bidirectionnel |

### Put to Other Uses (Nouveaux usages)
| # | Idée | Usage |
|---|---|---|
| P1 | **Blame Graph** — décomposer le gap en causes (ex: "gapé à 60% laning, 25% absence TF, 15% deaths solo") | Coaching tool |
| P2 | **Gap History** — profil de forces/faiblesses persistant sur plusieurs games, tracker la progression | Tracker de progression |
| — | **Punition Discord** maintenue comme feature principale en plus des outils de coaching | Fun + social |

### Eliminate (Supprimer)
| # | Critère supprimé | Raison |
|---|---|---|
| E1 | ❌ Heal/Shield donné (support) | Trop champion-dépendant (Thresh vs Soraka), pas indicateur de skill |
| E2 | ❌ Damage taken conditionnel (tanks) | Complexité technique (parser items), couvert par +/- Rating et Teamfight Rating |

### Reverse (Inverser)
| # | Idée | Concept |
|---|---|---|
| R1 | **Gap bidirectionnel** — mesurer si le gap vient de ta sous-performance ou de la surperformance adverse | Blame Graph enrichi : "gapé 70% ta faute, 30% adversaire a smurfé" |
| R2 | **MVP + Gap Award** — deux outputs : 🏆 MVP (plus gros gap positif) + 💀 Gap Award (plus gapé, punition) | Récompense + Punition |

### Reporté V2
- 📌 **Matchup-Adjusted Gap** — performance réelle vs performance attendue du matchup (nécessite base de stats externes)
- 📌 **Ajustement pression jungle** — atténuer le gap laning si le joueur se fait camp (détection présence jungle par zone)

## Matrice mise à jour (post-SCAMPER)

| Critère | TOP | JGL | MID | ADC | SUP |
|---|---|---|---|---|---|
| Gold diff | ✅ | ✅ | ✅ | ✅ | ✅ |
| XP/Level diff | ✅ | ✅ | ✅ | ✅ | ✅ |
| **KDA contextualisé** (ex S1) | ✅ | ✅ | ✅ | ✅ | ✅ |
| Kill participation | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Vision Impact** (ex S3) | ✅ | ✅ | ✅ | ✅ | ✅ (poids fort) |
| **CS efficiency** (ex S2) | ✅ | ✅ (camps) | ✅ | ✅ | ❌ |
| Solo kills | ✅ | ❌ | ✅ | ❌ | ❌ |
| Tourelles/Plates | ✅ | ❌ | ✅ | ✅ | ❌ |
| Objectifs (Drake/Baron/Herald) | ⚠️ | ✅ (critique) | ⚠️ | ❌ | ❌ |
| Gank effectiveness | ❌ | ✅ (critique) | ❌ | ❌ | ❌ |
| Counter-jungle | ❌ | ✅ | ❌ | ❌ | ❌ |
| Roaming impact | ⚠️ (TP) | ✅ | ✅ | ❌ | ✅ |
| Deaths solo | ✅ | ✅ | ✅ | ✅ | ✅ |
| Mourir avec summs up | ✅ | ✅ | ✅ | ✅ | ✅ |
| Perdre tourelle 1er | ✅ | ❌ | ✅ | ✅ | ❌ |
| Objectif perdu non contesté | ⚠️ | ✅ | ⚠️ | ❌ | ❌ |
| Peak Elo SoloQ | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Pressure Score** (ex C1) | ✅ | ❌ | ✅ | ✅ | ❌ |
| **Teamfight Rating** (ex C2) | ✅ | ✅ | ✅ | ✅ | ⚠️ |
| **Resource Efficiency** (ex C4) | ✅ | ✅ | ✅ | ✅ (critique) | ❌ |
| **+/- Rating** (ex A1) | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Momentum Score** (ex A2) | ✅ | ✅ | ✅ | ✅ | ✅ |

### Modificateurs globaux
- **M1** : Multiplicateur temporel (late game events × 3)
- **M2** : Peak Elo multiplicateur dynamique bidirectionnel

### Features bot
- 🏆 **MVP** — joueur qui a le plus gapé son opposant
- 💀 **Gap Award** — joueur le plus gapé (punition Discord)
- 📊 **Blame Graph** — décomposition des causes du gap
- 📈 **Gap History** — progression multi-games

## Idea Organization and Prioritization

### Thematic Organization (6 thèmes identifiés)

**Theme 1 — Métriques de Lane (Priorité 1)**
- CS diff, Gold diff, Solo kills, Tourelles/Plates, Perdre tourelle 1er
- Composite : Pressure Score (C1)
- Post-MVP : KDA contextualisé (S1), CS efficiency (S2)

**Theme 2 — Impact Teamfight (Priorité 2)**
- Kill participation, Damage share, Mourir 1er en TF
- Composite : Teamfight Rating (C2), Multi-kills
- Post-MVP : Resource Efficiency (C4)

**Theme 3 — Vision & Map Control (Priorité 3)**
- Vision Score, Objectifs sécurisés
- Enhanced : Roaming impact, Counter-jungle
- Post-MVP : Vision Impact (S3)

**Theme 4 — Modificateurs & Contexte (Priorité 4)**
- Peak Elo SoloQ, XP/Level diff
- Enhanced : Peak Elo bidirectionnel (M2), Momentum Score simplifié (A2)
- Post-MVP : +/- Rating (A1), Gap bidirectionnel (R1)

**Theme 5 — Erreurs Comportementales (Priorité 5)**
- Deaths solo, Mourir avec summs up
- Enhanced : Multiplicateur temporel (M1), Objectif perdu non contesté

**Theme 6 — Outputs Bot (Priorité 6)**
- MVP + Gap Award (core)
- Enhanced : Blame Graph (P1)
- Post-MVP : Gap History (P2, nécessite DB)

### Implementation Tiers

| Prio | Thème | Tier 1 (MVP Core) | Tier 2 (Enhanced) | Tier 3 (Post-MVP) |
|---|---|---|---|---|
| 1 | Lane | CS/Gold diff, Solo kills, Plates, Tour 1er | Pressure Score | KDA contextualisé, CS efficiency |
| 2 | Teamfight | KP, Damage share, Mourir 1er TF | TF Rating, Multi-kills | Resource Efficiency |
| 3 | Vision/Map | Vision Score, Objectifs | Roaming, Counter-jungle | Vision Impact |
| 4 | Modificateurs | Peak Elo, XP diff | Elo bidirectionnel, Momentum | +/- Rating, Gap bidirectionnel |
| 5 | Erreurs | Deaths solo, Summs up | Multiplicateur temporel, Obj non contesté | — |
| 6 | Outputs | MVP + Gap Award | Blame Graph | Gap History |

### V2 Backlog
- 📌 Matchup-Adjusted Gap (base de stats par matchup/rang)
- 📌 Ajustement pression jungle (détection présence jungle par zone)

## Session Summary

**Key Achievements:**
- 56 idées générées via 3 techniques (Mind Mapping, Analyse Morphologique, SCAMPER)
- 6 thèmes identifiés et priorisés
- Découpage clair en 3 tiers d'implémentation (MVP Core → Enhanced → Post-MVP)
- Décisions clés : MVP simplifié d'abord (stats brutes API), composites ensuite, contextualisation en V2

**Brainstorming Workflow Complete.**

## Notes techniques

- API : Match-v5 (stats post-game) + Timeline (events timestampés frame par frame)
- Peak Elo : league-v4
- Stack : TypeScript / Node.js / discord.js
