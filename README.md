# Adaptable CRM and ERP

One CRM/ERP that reshapes itself for each client: branding, menu, roles, fields, sales stages, wording and home screen. It has sign-in, a PostgreSQL database and permissions enforced on the server.

## Run it

You need Node 22.18 or newer.

```bash
npm install
npm start
```

The first start prints a one-time setup link. Open it to create the owner account, then create a workspace for your first client, empty or with sample records.

Without any settings, data is kept in a built-in database in `data/`, which suits trying it out and allows one server process. For real use, copy `.env.example` to `.env` and set `DATABASE_URL` to a PostgreSQL database and `APP_URL` to your https address. Tables are created on start.

### Host it on Render

`render.yaml` describes an always-on web service and a private PostgreSQL database, about $13 a month in December 2026 plus storage. In Render, choose New, Blueprint, and pick this repository. When it is live, open the service's logs for the setup link.

Paid databases there can be restored to any moment in the past 3 days on the free Hobby workspace, so export a copy regularly if you need more.

`/demo` serves the standalone prototype with sample data and no sign-in. You can also open `index.html` directly. `crm-demo.mp4` is a narrated walkthrough of that prototype (synthetic voice, Kokoro).

## Who can do what

| Person | Access |
|---|---|
| Owner | Creates, opens and archives every workspace; makes password reset links |
| Administrator | Everything inside one workspace, including Customize and Team |
| Member | Only the modules their role shows. The server does not send the rest, apart from the names that visible records refer to |

People join through a link made under Customize, Team. The app does not send email, so you pass the link on yourself. If the owner is locked out, run `npm run reset-link -- you@example.com` (stop the server first when using the built-in database).

## How it is built

| Part | What it does |
|---|---|
| `index.html` | The whole interface, plus the sample clients and guided demo |
| `web/live.js` | Sign-in, saving and the team screen, added only when the server runs the page |
| `server/app.ts` | Web addresses, sessions, security headers |
| `server/workspace.ts` | Permissions, saving, and the order, stock and invoice rules |
| `server/schema.ts` | What input is accepted |
| `migrations/` | Database tables |

- Edits are sent field by field. If two people change the same field, the last one wins.
- Creating, completing and invoicing orders, payments, and stock movements run on the server, one at a time per workspace. Stock is a history of movements, never a number that is overwritten.
- Other people's changes appear within about 15 seconds.

## Checks

```bash
npm run check
npm test
```

Tests use an in-memory database. Set `TEST_DATABASE_URL` to an empty PostgreSQL database to run them there.

## Not built yet

- Accounting, tax, payroll, and printable or emailed invoices
- Email sending and two-step sign-in
- Moving existing data in from another system
- Loading records in pages: a workspace is loaded whole, which suits thousands of records, not hundreds of thousands
- Backups: set these up on your PostgreSQL host
- Sign-in attempt limits are kept in memory, so run one server process
