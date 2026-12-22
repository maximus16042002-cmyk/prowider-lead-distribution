# Prowider: lead generation and automatic distribution

A customer sends an enquiry, and the system gives it to exactly three service providers straight away, following fixed rules, a monthly quota and a fair rotation. Built for the Book My Packers full stack assignment.

**Live demo:** https://prowider-lead-distribution-six.vercel.app

| Page | What it is for |
| --- | --- |
| [`/request-service`](https://prowider-lead-distribution-six.vercel.app/request-service) | Customer enquiry form, no login |
| [`/dashboard`](https://prowider-lead-distribution-six.vercel.app/dashboard) | All eight providers, updates by itself |
| [`/test-tools`](https://prowider-lead-distribution-six.vercel.app/test-tools) | Testing panel. The password is in my submission, not in this repo |

**Built with:** Next.js 16 (React, TypeScript, API routes), PostgreSQL, plain SQL through `pg`, Zod for input checks, Vitest. There is no ORM, because the locking and constraints are the important part here and plain SQL keeps them easy to see.

## Run it locally

You need Node.js 22.12 or newer and Docker (or any PostgreSQL 14+).

```bash
docker run -d --name prowider-pg -e POSTGRES_PASSWORD=local -e POSTGRES_DB=prowider -p 127.0.0.1:55432:5432 postgres:17-alpine
npm install
cp .env.example .env.local     # then fill in WEBHOOK_SECRET and TEST_TOOLS_PASSWORD
npm run db:setup               # creates the tables, services, providers and rules
npm run dev                    # http://localhost:3000
```

Tests use a separate database called `prowider_test`, which they create themselves:

```bash
npm test
```

There is also an end-to-end check that works on any running copy, local or hosted. It clears the demo data:

```bash
node scripts/check-live.mjs http://localhost:3000
```

## Deployment

Hosted on Vercel with a Neon PostgreSQL database.

1. Import the GitHub repo in Vercel.
2. Add a Neon database from the project's Storage tab, in the Singapore region. That sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`. `vercel.json` runs the app in Singapore too: saving one lead takes several queries, so the app and database should be close together.
3. Add `WEBHOOK_SECRET` and `TEST_TOOLS_PASSWORD` as environment variables.
4. Deploy. `npm run build` runs `scripts/setup-db.mjs` first, which creates anything missing and never overwrites existing data.

## How a lead is distributed

| Service | Always gets the lead | Shares the remaining places |
| --- | --- | --- |
| 1 | Provider 1 | 2, 3, 4 (two of them) |
| 2 | Provider 5 | 6, 7, 8 (two of them) |
| 3 | Providers 1 and 4 | 2, 3, 5, 6, 7, 8 (one of them) |

The rules are rows in the `allocation_rules` table, not code. The logic is in [`lib/allocation.ts`](lib/allocation.ts):

1. Check the mandatory providers. If one is inactive or out of quota, the lead is saved as **pending** with the reason. It is never quietly given to someone else.
2. Fill the remaining places from the rotation. `rotation_state` remembers the last provider served for each service, and the next lead starts after them. Inactive and full providers are skipped.
3. If there are not enough rotation providers left, the lead is pending too. A lead goes to three providers or to none.

Pending leads are tried again, oldest first, after a successful payment renews a quota, or from the button on `/test-tools`.

Provider 1 is mandatory for both Service 1 and Service 3, so it runs out first. If you generate 20 mixed leads, a few of them **should** end up pending.

## How simultaneous requests are handled

Saving the enquiry, choosing providers, using up quota, creating the assignments and queueing the emails all happen in **one database transaction**. Any error undoes all of it.

- **Duplicate enquiries:** `UNIQUE (mobile, service_id)` decides, with `INSERT ... ON CONFLICT DO NOTHING`. There is no "check first, insert later" gap. Numbers are normalised first, so `+91 99999 99999` equals `9999999999`.
- **Fair rotation:** the service's `rotation_state` row is locked with `SELECT ... FOR UPDATE`, so leads for one service take turns.
- **Quota:** services share providers, so the candidate provider rows are locked too, always in id order. Every request takes its locks in the same order, so two requests cannot block each other forever. If PostgreSQL still reports a deadlock, the transaction is run again.
- **Last line of defence:** the database refuses bad data even if the code has a bug. `CHECK (used <= quota)`, `UNIQUE (lead_id, provider_id)`, `UNIQUE (lead_id, slot)`, and a trigger that runs at commit and rejects any allocated lead without exactly three assignments.

## Payment webhook

`POST /api/subscribe` only creates a pending payment. A visitor's browser cannot activate a subscription. That happens only in the webhook, after these checks:

- **Signature:** the header is `x-webhook-signature: t=<unix time>,v1=<hex>`, where the hex is an HMAC-SHA256 of `<t>.<raw body>` using the shared secret. It is compared in constant time, and anything older than 5 minutes is refused, so a recorded request cannot be replayed later.
- **Amount:** the amount and currency must match the payment we created.
- **Duplicates:** the event id is the primary key of `payment_events`. Recording the event and resetting the quota are in the same transaction, so the same event can only reset the quota once, even if several copies arrive together. A different event for a payment that is already paid does not reset it either.
- **Failed payments:** `payment.failed` marks the payment as failed and leaves the subscription and quota alone.

A duplicate gets HTTP 200 with `"result": "duplicate"`. It is ignored, but an error code would make a real gateway keep sending it.

`payment_events` holds every accepted event. `webhook_log` holds every call, including refused ones.

## When a notification fails

Each assignment gets a row in `notifications`, written in the same transaction. Emails are sent after the customer has their answer. If sending fails, the lead and its assignments stay, the error is recorded, and it can be retried. Retrying only reads and updates `notifications`, so it cannot create assignments. Two retries at once do not send the same email twice (`FOR UPDATE SKIP LOCKED`).

The email service is simulated: nothing is really sent. A switch on `/test-tools` makes it fail.

## Database design

| Table | Holds |
| --- | --- |
| `services`, `providers`, `provider_services` | The three services, eight providers, and who offers what |
| `allocation_rules` | Mandatory and rotation providers for each service |
| `rotation_state` | Where each service's rotation stopped |
| `leads` | Enquiries, with status `allocated` or `pending` and the reason |
| `lead_assignments` | Which three providers got each lead |
| `provider_quota` | Leads used per provider per month (India time) |
| `notifications` | One email per assignment, with status, attempts and last error |
| `subscriptions`, `payments` | Subscription state and payment records |
| `payment_events`, `webhook_log` | Payment history and every webhook call |

Full schema: [`db/schema.sql`](db/schema.sql). A new month needs no scheduled job: the first lead of the month creates new quota rows.

## API

Errors look like `{ "error": "...", "fields": { "mobile": "..." } }`.

| Method and path | Body or query | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/leads` | `customerName`, `mobile`, `city`, `serviceId` (1 to 3), `description` | `201` with `leadId`, `status`, and `providerIds` or `reason` | `400` invalid, `409` duplicate |
| `GET /api/dashboard` | `search`, `service`, `pages=1:2,5:3` (provider:page) | `200` with `providers` | |
| `POST /api/subscribe` | `providerId` | `201` with `paymentId`, `amountPaise`, `status: "pending"` | `400`, `404` |
| `POST /api/webhook/payment-success` | Signed event, see below | `200` with `result` | `400`, `401` signature, `404`, `422` amount |

```json
{
  "id": "evt_123",
  "type": "payment.succeeded",
  "data": { "paymentId": "<from /api/subscribe>", "amountPaise": 99900, "currency": "INR" }
}
```

`type` can also be `payment.failed`, with an optional `data.failureReason`.

The testing panel uses `/api/test/*` (`login`, `state`, `payment`, `retry`, `provider`, `email-failure`, `reset`). All except `login` need the signed, http-only cookie that the password gives.

## Decisions where the brief was open

- **"Without selecting any Service"** (section 5) does not fit with Service Type being a form field and the duplicate rule needing it. I read it as "without logging in", so the service is required.
- **Quota after payment:** the brief limits providers to 10 leads a month and also asks for the quota to reset to 10 after payment. So a provider who pays can receive 10 more that month. "Total received" on the dashboard keeps counting.
- **Live updates** use polling every 2 seconds. It works on serverless hosting without a separate socket server, and a tab that is hidden stops asking until you return to it.
- **The dashboard is public** because the brief asks for one common testing dashboard. A real version would need provider logins, since it shows customer phone numbers. Please use made-up details.
