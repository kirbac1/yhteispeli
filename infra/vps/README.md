# Hosting the web UI on a VPS

When `deploy_web = false` in `infra/terraform.tfvars`, Azure runs the API, background worker,
PostgreSQL 17, Azure Service Bus, Key Vault and Application Insights, and your VPS runs the
Next.js web container.

```
  browser ──HTTPS──▶ VPS (Caddy/Nginx → Next.js :3000)
                          │ /api/* forwarded to API_URL (TLS 1.2+)
                          ▼
                     Azure Container Apps (ca-yhteispeli-api)
                          │
                          ├──▶ PostgreSQL 17 (psql-yhteispeli-…)
                          └──▶ outbox_events → ca-yhteispeli-worker → Azure Service Bus
```

The browser still only talks to your VPS domain, so no CORS configuration is needed.

## Prerequisites on the VPS

- Docker with Compose plugin (`docker compose version`)
- Ports `80` and `443` open (if serving HTTPS directly)
- DNS `A` / `AAAA` record pointing your domain to the VPS IP

## 1. Deploy the Azure backend first

Follow `infra/README.md` (bootstrap + push `main` + seed once with `reset_demo_data=true`).
Copy the `API_URL` printed in the GitHub Actions **Deploy** run summary (or run
`terraform -chdir=infra output -raw api_url`).

Verify the Azure API directly:

```bash
curl -sS "$API_URL/health"
# {"ok":true}
```

## 2. Configure the VPS

Clone the repository on your VPS, then create `infra/vps/.env`:

```bash
cd infra/vps
cp .env.example .env
```

Edit `.env` and set `API_URL` to your Azure API HTTPS URL (and `DOMAIN` if using bundled Caddy).

## 3. Start the web UI

### Option A: Fresh VPS (bundled Caddy with automatic Let's Encrypt HTTPS)

```bash
docker compose --profile caddy up -d --build
```

### Option B: VPS already running Nginx / Caddy / Traefik

```bash
docker compose up -d --build
```

The container listens only on `127.0.0.1:3000` (or `WEB_PORT`). Point your existing host reverse
proxy at `http://127.0.0.1:3000`. Example Nginx location block:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## 4. Verify end-to-end

```bash
curl -sS https://<your-domain>/api/health
# {"ok":true}
```

Open `https://<your-domain>` in a browser. The first request after an idle spell may take a few
seconds if `min_replicas = 0` on `ca-yhteispeli-api` (set `min_replicas = 1` in
`infra/terraform.tfvars` during interview week to eliminate cold starts).

## Updating the web UI

```bash
git pull
cd infra/vps
docker compose up -d --build          # or add --profile caddy
```
