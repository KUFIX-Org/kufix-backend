# KUFIX Backend

Express.js + PostgreSQL REST API for the KUFIX marketplace. This project is JavaScript-only (ES modules); it contains no TypeScript files and no TypeScript dependencies.

## Repository

Canonical repository: <https://github.com/KUFIX-Org/kufix-backend>

```bash
git clone https://github.com/KUFIX-Org/kufix-backend.git
cd kufix-backend
```

## Stack

- Node.js 20+
- Express 4
- PostgreSQL
- Drizzle ORM / drizzle-kit (JavaScript config and schema)
- Zod-free manual validation in `src/lib/http.js`
- Swagger UI at `http://localhost:4000/api/docs`
- Paystack (required for production wallet deposits and payouts; local simulations are development-only)

## Quick start

From the repository root:

```bash
cp .env.example .env
# Fill in DATABASE_URL, SESSION_SECRET, Cloudinary credentials, and allowed origins. Never commit .env.
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

The server validates its environment, checks PostgreSQL connectivity, and applies pending versioned migrations before listening.

- Healthcheck: `http://localhost:4000/api/health`
- Swagger UI: `http://localhost:4000/api/docs`
- OpenAPI JSON: `http://localhost:4000/api/openapi.json`

See [SETUP.md](./SETUP.md) for full local/database instructions and seeded accounts.

## Design notes

- **No hardcoded catalogue data at runtime.** Service categories, service providers, demo users and Nigerian banks are inserted manually with `npm run db:seed`.
- **Sessions:** login/register return a signed token and set a `kufix_session_v3` httpOnly cookie. Use the cookie or an Authorization bearer header; session tokens are not accepted in URLs. Cookie policy is controlled by `COOKIE_SAMESITE` / `COOKIE_SECURE`.
- **CORS:** only origins listed in `FRONTEND_ORIGIN` (comma-separated allowed) and `BACKEND_ORIGIN` are allowed, with credentials enabled.
- **Logging:** Pino HTTP logs API request IDs, route templates, status and duration without URLs, headers, IPs, request bodies or raw errors. Development logs are human-readable; production logs are structured JSON. Sensitive fields are redacted as defense in depth.
- **Rate limits and pagination:** API/write/auth/upload requests are bounded, and list endpoints accept `page` and `limit` (default 20; dashboard, chat, wallet, admin withdrawal and pending verification lists default to 50; maximum 100). Production requires `REDIS_URL` and uses Redis for shared rate-limit counters; local development can use the in-memory store. If deployed behind a reverse proxy, set `TRUST_PROXY_HOPS` to the exact trusted hop count; do not trust arbitrary forwarded headers.
- **Database changes:** edit `src/db/schema.js`, generate and review a migration with `npm run db:generate -- --name=<change>`, then commit the generated SQL and metadata. The server applies pending migrations at startup; do not use `db:push` for production deployments.
- **Paystack webhook:** mounted at `/api/paystack/webhook` before the JSON parser so the raw body can be verified with HMAC SHA512. Deposit callback/webhook processing is idempotent by the Paystack reference.
- **Uploads:** new public images and private verification documents are stored in Cloudinary. Verification documents use authenticated delivery and are served only through `/api/documents/:id`. Existing local upload URLs continue to work during migration.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start with Node.js watch mode |
| `npm start` | Start production server |
| `npm run check` | Syntax-check server entry points |
| `npm run db:push` | Push the Drizzle schema directly (development only) |
| `npm run db:generate` | Generate SQL migrations from the schema |
| `npm run db:migrate` | Apply generated migrations |
| `npm run db:studio` | Open Drizzle Studio |
| `npm run db:seed` | Upsert the demo data |
