# Amora Tea — Full Website + Admin Panel

Indian tea export website: public site, backend API, and a protected admin dashboard.

## What's inside

```
amora-tea/
├── public/              → public website (served at /)
│   ├── index.html       → Homepage
│   ├── products.html    → Tea Products
│   ├── buyer-portal.html    → Buyer enquiry form
│   ├── exporter-portal.html → Exporter lot-listing form
│   ├── about.html
│   ├── contact.html     → Contact form
│   ├── css/style.css
│   ├── js/main.js
│   └── assets/          → images (hero + tea variety photos)
├── admin/
│   └── admin.html       → Admin dashboard (served at /admin/admin.html)
├── data/
│   └── db.json          → all form submissions get stored here
├── server.js            → Express server (API + static hosting)
├── db.js                → tiny JSON file-based data store
├── package.json
├── .env                 → ADMIN_KEY is already set here (see below)
└── .env.example
```

## Admin key

A working admin key is already generated and set in `.env`:

```
ADMIN_KEY=Amora-g4ws5Um7aaI4dRYcyPMD-piT
```

Use this exact string to log into the admin dashboard. **Change it before you
deploy this anywhere public** — just edit the `ADMIN_KEY` value in `.env` and
restart the server. Never commit `.env` to a public repo.

## Run it

```bash
npm install
npm start
```

Then open:

- Public site: http://localhost:3000
- Admin dashboard: http://localhost:3000/admin/admin.html
  (log in with the `ADMIN_KEY` above)

Server runs on port 3000 by default (change `PORT` in `.env` if needed).

## How it works

- `contact.html`, `buyer-portal.html`, and `exporter-portal.html` each have a
  form that POSTs JSON to `/api/contact`, `/api/buyer`, or `/api/exporter`.
- Submissions are saved to `data/db.json` under `contact` / `buyer` / `exporter`,
  each with an auto-generated `id`, `created_at` timestamp, and `status: "new"`.
- The admin dashboard (`admin/admin.html`) calls:
  - `GET /api/admin/:type` to list rows (requires `x-admin-key` header)
  - `PATCH /api/admin/:type/:id` to update a row's status (`new` / `contacted` / `closed`)
- If `ADMIN_KEY` isn't set, the admin API returns `503` and the dashboard shows
  the login screen with an error — it never silently lets anyone in.
- The admin key is checked server-side only (`server.js`); the dashboard just
  sends whatever you type as a request header, it has no key baked in.

## Notes

- Storage is a flat JSON file (`data/db.json`) — fine for getting started or
  low volume. For production-scale traffic, swap `db.js` for a real database
  (Postgres, MySQL, etc.) without touching the frontend or admin panel.
- `node_modules` is **not** included in this zip — run `npm install` first.
