# Déploiement — Oracle Cloud Free Tier

Cible : instance ARM Ampere A1 (Always Free), Ubuntu 22.04+, Node.js 22, PostgreSQL et PM2 sur la même VM.

## 1. Créer la VM

1. Console Oracle Cloud → Compute → Instances → Create instance.
2. Image : Ubuntu 22.04 (aarch64). Shape : VM.Standard.A1.Flex (ex. 2 OCPU / 12 GB — Always Free).
3. Ajouter ta clé SSH, créer, noter l'IP publique.
4. Aucun port entrant à ouvrir : le bot fait uniquement des connexions sortantes (Discord + Riot).

## 2. Installer Node.js 22 + PostgreSQL

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs postgresql postgresql-contrib git
node -v   # v22.x
```

## 3. Créer la base

```bash
sudo -u postgres psql <<'SQL'
CREATE USER loltracker WITH PASSWORD 'CHANGE_ME';
CREATE DATABASE loltracker OWNER loltracker;
SQL
```

## 4. Déployer le bot

```bash
git clone <repo-url> ~/lol-tracker-bot
cd ~/lol-tracker-bot
npm ci
npm run build
cp .env.example .env
nano .env   # DISCORD_TOKEN, RIOT_API_KEY, DATABASE_URL=postgres://loltracker:CHANGE_ME@localhost:5432/loltracker
```

Le schéma SQL est appliqué automatiquement au démarrage (idempotent).

## 5. PM2

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup   # exécuter la commande affichée pour l'autostart au boot
pm2 logs lol-tracker-bot
```

## 6. Validation live (Phase 5 du plan)

1. `pm2 logs` : `Discord bot connected as ...` puis `LoL Tracker Bot started`.
2. Sur Discord : `/setchannel` dans le salon des résultats (le bot doit y avoir les permissions Voir le salon, Envoyer des messages et Intégrer des liens — il y poste une confirmation), `/register Pseudo#TAG` pour 5 joueurs, `/players` pour vérifier.
3. Jouer une partie en 5-stack (flex/normal/clash) : le recap + MVP + Gap Award doivent apparaître < 5 min après la fin.
4. `sudo reboot` : le bot doit revenir tout seul (PM2 startup) et reprendre le polling depuis l'état en base.

## Maintenance

- Ajuster les poids : éditer `config/weights.json` puis `pm2 restart lol-tracker-bot` (pas de rebuild).
- Mettre à jour : `git pull && npm ci && npm run build && pm2 restart lol-tracker-bot`.
- Logs : `pm2 logs`, monitoring : `pm2 monit`, espace disque : `df -h`.
