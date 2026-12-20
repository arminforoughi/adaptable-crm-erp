# Adaptable CRM and ERP

Describe a business in a sentence and get a working CRM and ERP shaped to it: its own words, sales stages, fields, roles, schedule and home screen. Then keep changing it by typing what you want.

**Who it is for:** consultants and small agencies who set up business software for small companies. Off-the-shelf systems make a dog groomer work in "opportunities" and "accounts", and adapting them is slow, specialist work.

## How it uses Fireworks Nexus

Every description and change goes to [Nexus Auto](https://docs.fireworks.ai/nexus/auto) (model ID `auto`), which picks a model for that request. The screen then shows which model answered, how long it took, and a list of what changed.

```
your words ─► server/nexus.ts ─► Nexus Auto ─► small JSON spec ─► checked and rebuilt ─► workspace
                     ▲                                  │
                     └──── problem sent back, once ─────┘
```

- **The model proposes, the server decides.** Ids, references, limits and permissions are set in code. A poor answer can look odd but cannot break a workspace.
- **Changes keep your records.** Stages, fields and roles keep their ids, so existing deals stay where they are. Undo reverses a change.
- **The list of changes is worked out by comparing the two setups.** It is not the model's own account.
- **What leaves the server:** your text and, for a change, the setup, including schedule column names, which may be staff names. Customer records, the owners list and the logo are not sent.
- **When Nexus fails** (no key, limit reached, too slow, unusable answer), nothing changes and the screen says why. Templates and hand editing still work.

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

`/demo` serves the standalone version with sample companies and no sign-in. You can also open `index.html` directly.

### Connect Nexus

Copy `.env.example` to `.env`, set `FIREWORKS_API_KEY` to a key from your Nexus or Fireworks account, and restart. **New client** then asks what the business does, and **Customize** gets a box for changes. Set `PUBLIC_DEMO=1` to let visitors to `/demo` use it without signing in, within limits.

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
| `server/nexus.ts` | Asks Nexus, checks the answer, builds the setup |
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
npm run eval
```

`npm test` needs no key: it uses a stand-in for Nexus. `npm run eval` sends 6 businesses and 6 changes to the real Nexus, checks each answer against what was asked, and prints models, times and tokens. It spends credits.

Tests use an in-memory database. Set `TEST_DATABASE_URL` to an empty PostgreSQL database to run them there.

## Not built yet

- Descriptions shape the existing modules. They cannot invent a new kind of module
- A description is one request, not a conversation
- Accounting, tax, payroll, and printable or emailed invoices
- Email sending and two-step sign-in
- Moving existing data in from another system
- Loading records in pages: a workspace is loaded whole, which suits thousands of records, not hundreds of thousands
- Backups: set these up on your PostgreSQL host
- Sign-in attempt limits are kept in memory, so run one server process

## How it was made

Built during the buildathon week, starting December 18, 2026, with AI coding assistance from Claude Code. Open-source parts: Fastify, Zod, node-postgres and PGlite, with fonts from Google Fonts. The sample companies and people are made up.
