# KUFIX Backend

Express.js + PostgreSQL REST API for the KUFIX marketplace. This project is JavaScript-only (ES modules); it contains no TypeScript files and no TypeScript dependencies.

## Stack

- Node.js 20+
- Express 4
- PostgreSQL
- Drizzle ORM / drizzle-kit (JavaScript config and schema)
- Zod-free manual validation in `src/lib/http.js`
- Swagger UI at `http://localhost:4000/api/docs`
- Paystack (required for production wallet deposits and payouts; local simulations are development-only)

## Quick start

```bash
cp .env.example .env
# Configure DATABASE_URL, SESSION_SECRET, Cloudinary credentials, and allowed origins
npm install
npm run db:push
npm run db:seed
npm run dev
```

- Healthcheck: `http://localhost:4000/api/health`
- Swagger UI: `http://localhost:4000/api/docs`
- OpenAPI JSON: `http://localhost:4000/api/openapi.json`

See [SETUP.md](./SETUP.md) for full local/database instructions and seeded accounts.

## Design notes

- **No hardcoded catalogue data at runtime.** Service categories, service providers, demo users and Nigerian banks live under `seed/data/` and are inserted manually with `npm run db:seed`.
- **Sessions:** login/register return a signed token and set a `kufix_session_v3` httpOnly cookie. Use the cookie or an Authorization bearer header; session tokens are not accepted in URLs. Cookie policy is controlled by `COOKIE_SAMESITE` / `COOKIE_SECURE`.
- **CORS:** only origins listed in `FRONTEND_ORIGIN` (comma-separated allowed) and `BACKEND_ORIGIN` are allowed, with credentials enabled.
- **Paystack webhook:** mounted at `/api/paystack/webhook` before the JSON parser so the raw body can be verified with HMAC SHA512. Deposit callback/webhook processing is idempotent by the Paystack reference.
- **Uploads:** new public images and private verification documents are stored in Cloudinary. Verification documents use authenticated delivery and are served only through `/api/documents/:id`. Existing local upload URLs continue to work during migration.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start with Node.js watch mode |
| `npm start` | Start production server |
| `npm run check` | Syntax-check server entry points |
| `npm run db:push` | Push the Drizzle schema to PostgreSQL |
| `npm run db:generate` | Generate SQL migrations from the schema |
| `npm run db:migrate` | Apply generated migrations |
| `npm run db:studio` | Open Drizzle Studio |
| `npm run db:seed` | Upsert the demo data from `seed/` |

## Project layout

```text
src/
  app.js              Express app, CORS, Swagger, route mounting
  config/lookups.js   Non-catalogue lookup constants (document types, statuses)
  db/                 Pool, Drizzle client, 20-table schema
  lib/                Auth, marketplace, wallet, chat, verification, Paystack helpers
  middleware/         Error handling and multer upload middleware
  routes/             REST route modules
openapi/index.js      Swagger/OpenAPI endpoint catalog
seed/data/            Categories, banks, admin, demo users and provider profiles
seed/index.js         Manual seed runner
uploads/              Runtime upload directories (git-kept empty)
```
