# Deploying gymtrackerv2 to the VPS

One-time:
1. Copy `deploy/nginx-gymtrackerv2.conf`'s two `location` blocks into the
   server block that already serves your domain (TLS already terminated
   there, which is what makes Web Bluetooth work on your phone).
2. `mkdir -p /var/www/gymtrackerv2` on the VPS.

Each deploy:
1. Locally: `npm run build`, then `rsync -av --delete dist/ your-vps:/var/www/gymtrackerv2/`.
2. On the VPS: `git pull` in the repo checkout, then from `backend/`:
   `docker compose -f docker-compose.prod.yml up -d --build`
   (runs migrations automatically on backend startup).
3. `nginx -t && systemctl reload nginx` if you changed the nginx config.

Notes:
- `backend/.sqlx` is a committed query cache the Docker build reads instead
  of connecting to a live DB - regenerate it after changing any `sqlx::query!`
  call: `cd backend && DATABASE_URL=... cargo sqlx prepare`.
- The compose file's postgres here is separate from any DB the old automerge
  app uses - a fresh volume, fine for a test deploy.
