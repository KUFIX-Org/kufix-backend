# KUFIX Backend Setup

## 1. Clone the repository

Canonical repository: <https://github.com/KUFIX-Org/kufix-backend>

```bash
git clone https://github.com/KUFIX-Org/kufix-backend.git
cd kufix-backend
```

## 2. Requirements

- Node.js 20 or newer
- PostgreSQL 14 or newer (local, Docker, or hosted)
- Optional: Paystack test keys if you want to exercise live payment redirects

## 3. Create the database

Example using `psql`:

```bash
createdb kufix
```

Or with Docker:

```bash
docker run --name kufix-postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=kufix \
  -p 5432:5432 \
  -d postgres:16
```

## 4. Configure environment

```bash
cp .env.example .env
```

Minimum local values:

```env
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/kufix
SESSION_SECRET=replace-with-a-long-random-secret
FRONTEND_ORIGIN=http://localhost:5173
BACKEND_ORIGIN=http://localhost:4000
PORT=4000
# TRUST_PROXY_HOPS=1  # only when deployed behind exactly one trusted reverse proxy
COOKIE_SAMESITE=lax
COOKIE_SECURE=false
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
NODE_ENV=development
```

Generate a strong secret:

```bash
openssl rand -hex 32
```

The placeholder above is for local development only. Use a unique generated `SESSION_SECRET` in every shared or production environment, and never commit `.env` or real credentials to the repository.

If the frontend and backend are on different registrable domains, use `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true`, and serve both over HTTPS.

## 5. Install and migrate

```bash
npm install
npm run db:migrate
```

The server also checks the PostgreSQL connection and applies pending versioned migrations before listening. When changing `src/db/schema.js`, generate a migration with `npm run db:generate -- --name=<change>`, review the generated SQL, and commit it with the metadata under `drizzle/`. Do not use `db:push` for production deployments.

Paginated list endpoints accept `page` and `limit` (default 20; dashboard, chat, wallet, admin withdrawal and pending verification lists default to 50; maximum 100). Production requires `REDIS_URL` and uses Redis for shared rate-limit counters; local development can use the in-memory store. Configure `TRUST_PROXY_HOPS` only when the server is behind a known reverse-proxy chain.

## 6. Seed the demo data

```bash
npm run db:seed
```

The seed runner is idempotent: it upserts categories, banks, users and provider profiles. It does not seed chats, bookings, wallet transactions or reviews; create those through the API while testing.

The seed creates an admin account, customer/provider/admin demo accounts, and six professional provider profiles. Their email addresses and passwords are defined in the seed data and are intended for local testing only. Change or remove these default credentials before deploying anywhere shared or public.

## 7. Run the server

```bash
npm run dev
```

Verify:

```bash
curl http://localhost:4000/api/health
curl http://localhost:4000/api/categories
curl http://localhost:4000/api/providers
```

Open Swagger docs at <http://localhost:4000/api/docs>.

## 8. Payment testing

Without `PAYSTACK_SECRET_KEY`, wallet deposits and withdrawal approvals can be simulated only outside production. Production deposits and payouts fail closed until Paystack is configured. Set a Paystack test secret key in `.env` to use Paystack's hosted deposit flow. Configure the Paystack dashboard webhook URL as:

```text
http://<your-public-backend-host>/api/paystack/webhook
```

The webhook verifies the `x-paystack-signature` header against the raw request body.

## 9. Uploads

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` using the credentials from your Cloudinary console. Keep these server-side credentials out of frontend code and source control.

Public profile and work images are uploaded to Cloudinary and delivered through secure HTTPS URLs. Provider verification documents are uploaded as authenticated Cloudinary assets and downloaded through the authenticated `/api/documents/:id` endpoint. Existing media stored in the local `uploads/` folders remains available during migration.

## 10. Troubleshooting

- `ECONNREFUSED 127.0.0.1:5432` — PostgreSQL is not running or `DATABASE_URL` is wrong.
- `relation "users" does not exist` — verify and apply the committed migrations with `npm run db:migrate`.
- Empty `/api/banks` or `/api/providers` — run `npm run db:seed`.
- Browser login works but dashboard says please log in — confirm the frontend origin is listed in `FRONTEND_ORIGIN` and cookie settings match your domains.
- Pino logs are compact and readable in development, and structured JSON in production. Use `X-Request-Id` to correlate API requests; URLs, headers, IPs, cookies, request bodies and raw error details are excluded.
- `CORS` error — restart the backend after changing `.env`; allowed origins are computed at startup.
- `git push` fails or the new commits are missing from GitHub — check `git remote -v` and confirm it points to the organization repo above; a remote URL change alone does not upload local commits.
- Startup lists missing environment variable names without printing their values. Cloudinary is required in every environment; Paystack and explicit frontend/backend origins are required in production.
