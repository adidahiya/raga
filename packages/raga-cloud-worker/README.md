# `@adahiya/raga-cloud-worker`

Serverless Cloudflare Worker + D1 + R2 sync backend for Raga Cloud Audio & Mobile Sync (see `docs/2026-12-29-cloud-audio-and-mobile-sync-spec.md`).

## Live Deployment (Cloudflare Account)

From `packages/raga-cloud-worker`:

1. Create the D1 database and copy its `database_id` into `wrangler.toml`:
   ```bash
   npx wrangler d1 create raga-cloud-sync
   ```
2. Create the private R2 bucket (keep public access disabled):
   ```bash
   npx wrangler r2 bucket create raga-cloud
   ```
3. Apply D1 migrations:
   ```bash
   npx wrangler d1 migrations apply raga-cloud-sync --remote
   ```
4. Generate and store a 256-bit Bearer token secret:
   ```bash
   openssl rand -hex 32 | npx wrangler secret put RAGA_API_TOKEN
   ```
5. Deploy the Worker:
   ```bash
   npx wrangler deploy
   ```

## Local Testing

```bash
yarn workspace @adahiya/raga-cloud-worker test
```
