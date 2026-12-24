# Amora Tea

Node.js + Express website with PostgreSQL-backed enquiries and the first backend foundation for Buyer/Exporter email OTP accounts.

## Required Render environment variables

- `DATABASE_URL`: Render PostgreSQL **Internal Database URL** (keep private).
- `ADMIN_KEY`: long random secret for the existing admin API.
- `RESEND_API_KEY`: API key from Resend for sending email OTPs.
- `EMAIL_FROM`: sender address on a domain verified in Resend, e.g. `Amora Tea <login@yourdomain.com>`.

Do not commit real credentials to GitHub or share them in screenshots.

## Email OTP flow

1. `POST /api/auth/request-otp` with `{ "email", "role": "buyer"|"exporter", "intent": "register"|"login", "name", "company", "country", "phone" }`.
2. `POST /api/auth/verify-otp` with `{ "email", "otp" }`.
3. A successful verification returns a bearer token and a safe user profile. Use `Authorization: Bearer <token>` with `GET /api/me`.

OTP is six digits and expires after five minutes. Five incorrect attempts invalidate it. Registration is open; no admin approval is required. Existing deactivated users cannot log in.

## Admin account controls

Use `x-admin-key: <ADMIN_KEY>`:
- `GET /api/admin/users` (optional `?role=buyer` or `?role=exporter`)
- `PATCH /api/admin/users/:id/status` with `{ "status": "deactivated" }` or `{ "status": "active" }`

The Admin UI still needs its user-management screen; these endpoints are the backend foundation only.

## Database

On startup, the app creates the required PostgreSQL tables automatically. The database layer no longer writes to a local JSON file. Existing JSON records are not automatically migrated by this change; back up/export any records before switching storage.

## Important

Configure and test Resend before expecting OTP emails. Resend generally requires sender-domain verification for production sending. Do not expose `DATABASE_URL`, `ADMIN_KEY`, or `RESEND_API_KEY` in browser code.
