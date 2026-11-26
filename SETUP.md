# KUFIX Backend Setup

## 1. Requirements

- Node.js 20 or newer
- PostgreSQL 14 or newer (local, Docker, or hosted)
- Optional: Paystack test keys if you want to exercise live payment redirects

## 2. Create the database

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

## 3. Configure environment

```bash
cd Kufix-Backend
cp .env.example .env
```

Minimum local values:

```env
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/kufix
SESSION_SECRET=replace-with-a-long-random-secret
FRONTEND_ORIGIN=http://localhost:5173
BACKEND_ORIGIN=http://localhost:4000
PORT=4000
COOKIE_SAMESITE=lax
COOKIE_SECURE=false
```

Generate a strong secret:

```bash
openssl rand -hex 32
```

If the frontend and backend are on different registrable domains, use `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true`, and serve both over HTTPS.

## 4. Install and migrate

```bash
npm install
npm run db:push
```

`db:push` creates all tables directly from `src/db/schema.js`. For a migration-based workflow use `npm run db:generate` followed by `npm run db:migrate`.

## 5. Seed the demo data

```bash
npm run db:seed
```

The seed runner is idempotent: it upserts categories, banks, users and provider profiles. It does not seed chats, bookings, wallet transactions or reviews; create those through the API while testing.

Seeded accounts:

| Account | Email | Password |
| --- | --- | --- |
| Admin | `Kufix.official@gmail.com` | `12345678` |
| Customer demo | `customer@kufix.test` | `Demo123!` |
| Provider demo | `provider@kufix.test` | `Demo123!` |
| Admin demo | `admin@kufix.test` | `Demo123!` |

The six demo professional profiles use `KufixPro2026!` with the provider email addresses defined in `seed/data/providers.js`. Check that file for the exact addresses.

## 6. Run the server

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

## 7. Payment testing

Without `PAYSTACK_SECRET_KEY`, wallet deposits and admin withdrawal approvals run in simulation mode. Set a Paystack test secret key in `.env` to use Paystack's hosted deposit flow. Configure the Paystack dashboard webhook URL as:

```text
http://<your-public-backend-host>/api/paystack/webhook
```

The webhook verifies the `x-paystack-signature` header against the raw request body.

## 8. Uploads

Runtime upload folders are intentionally empty in git:

```text
uploads/public/     served at /uploads
uploads/private/verification/   private documents
```

Back them up separately in production; they are not stored in PostgreSQL.

## 9. Troubleshooting

- `ECONNREFUSED 127.0.0.1:5432` — PostgreSQL is not running or `DATABASE_URL` is wrong.
- `relation "users" does not exist` — run `npm run db:push`.
- Empty `/api/banks` or `/api/providers` — run `npm run db:seed`.
- Browser login works but dashboard says please log in — confirm the frontend origin is listed in `FRONTEND_ORIGIN` and cookie settings match your domains.
- `CORS` error — restart the backend after changing `.env`; allowed origins are computed at startup.
