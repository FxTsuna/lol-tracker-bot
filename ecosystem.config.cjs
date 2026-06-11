module.exports = {
  apps: [
    {
      name: 'lol-tracker-bot',
      script: 'dist/index.js',
      cwd: __dirname, // weights.json and .env resolve relative to the repo root
      max_restarts: 10,
      restart_delay: 5000,
      env: { NODE_ENV: 'production' },
    },
  ],
};
