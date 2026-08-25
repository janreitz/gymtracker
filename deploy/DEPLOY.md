# Deploying gymtrackerv2 to the VPS

One-time, on the VPS:
1. Copy `deploy/nginx-gymtrackerv2.conf`'s two `location` blocks into the
   server block that already serves your domain (TLS already terminated
   there, which is what makes Web Bluetooth work on your phone).
2. `nginx -t && systemctl reload nginx`.

Every deploy, from the repo root on your machine:

```
VPS_HOST=jan@your-vps ./deploy.sh
```

This builds the frontend, rsyncs `dist/` to
`/home/jan/docker/data/gymtrackerv2/www/`, rsyncs `backend/` to
`/home/jan/docker/services/gymtrackerv2/`, and runs
`docker compose -f docker-compose.prod.yml up -d --build` there
(migrations run automatically on backend startup).

Notes:
- `backend/.sqlx` is a committed query cache the Docker build reads instead
  of connecting to a live DB - regenerate it after changing any `sqlx::query!`
  call: `cd backend && DATABASE_URL=... cargo sqlx prepare`.
- The compose file's postgres here is separate from any DB the old automerge
  app uses - its own named volume, fine for a test deploy.
- If you ever change the nginx location blocks, reload nginx manually -
  `deploy.sh` doesn't touch it.
