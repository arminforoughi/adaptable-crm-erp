# Tellbase

Describe a business in a sentence and get a working CRM and ERP shaped to it: its own words, sales stages, fields, roles, schedule and home screen. Then keep changing it by typing what you want.

**Who it is for:** consultants and small agencies who set up business software for small companies. Off-the-shelf systems make a dog groomer work in "opportunities" and "accounts", and adapting them is slow, specialist work.

## Tellbase app builder

Open the setup link from `npm start` and create the studio owner. At `/`, choose **Examples** → **Use Studio Desk template** for a local test with no key. Add a client, then a project linked to that client. Select **Open app** to use the same records full screen. Return through **Edit design** or find saved apps under **My apps** on the homepage.

For prompt generation, set `FIREWORKS_API_KEY` in `.env` and restart. Try “Build a vehicle inventory with unique VINs, customers and test drives linked to each.” Then ask “Add an optional mileage number to vehicles and show them as cards.”

- `POST /api/apps` accepts a prompt or the studio template. `server/builder.ts` validates the design and writes the first version. `ai/instructions/` contains the creation and editing instructions. The Zod schemas in the server supply the model's JSON contracts.
- `/builder/:id` edits the design and previews live records. Edits send the current design and request to Nexus. Record values stay on the server unless you include them in a prompt. Prompts are stored with design versions. Undo removes the latest design version only if it can preserve all records and populated fields.
- `/app/:id` uses the same renderer in `web/builder.js`. Each entity gets forms, search, sortable tables and cards. Supported fields are text, email, date, number, select and links to another record. The engine stores definitions and JSONB records in shared tables from `migrations/002_builder.sql`. Writes lock the app and check the revision before validating values and references.
- Generated apps are private to their creator. Every verified AuthKit user can build apps. Local password mode reserves the builder for the studio owner. The browser loads all records and paginates locally. Design edits can add entities and optional fields, rename labels and adjust appearance. Custom workflow code and team sharing are outside this builder.
- The existing CRM with team access, stock and invoice workflows remains at `/crm`. Its workspaces are separate from generated apps. The sections below cover that CRM.
- The builder uses inline forms and dedicated pages, never popups. Design changes are entered in the persistent **Update app** composer. **Profile** shows your account and provides sign-out.
- A submitted brief is retained in the current browser tab through WorkOS sign-in/sign-up. On return, generation starts automatically and opens the editor. Drafts expire for automatic submission after 30 minutes; failed generation leaves the text available to retry.
- AI generation and edits share a persistent quota of 40 requests per account per UTC day and 200 requests globally per day. Failed requests count toward the allowance. Templates do not consume AI quota.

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

The first start prints a one-time setup link. Open it to create the owner account, then open **CRM** to create a workspace for your first client, empty or with sample records.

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

## Sign in with WorkOS AuthKit

For local development the original sign-in works with all four WorkOS settings blank. Enable AuthKit by setting these together in the untracked `.env` and restarting.

- Copy `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` from the same WorkOS environment.
- Set `WORKOS_OWNER_EMAIL` to your verified studio owner email. Use the existing owner's email when migrating. Never use a shared address for this role.
- Generate `WORKOS_COOKIE_PASSWORD` once with `openssl rand -hex 32`. Keep separate values per environment.
- Register `http://localhost:3000/auth/callback` as a redirect URI and `http://localhost:3000/` as a logout redirect in WorkOS. For production use the corresponding HTTPS origin.

The hosted login uses PKCE and a state cookie. WorkOS verifies the email before the server links an existing account to a stable WorkOS user ID. Sign-up is open. Each verified account gets its own private app list and can generate apps using the server’s Fireworks credits, within daily quotas. The designated owner manages the shared CRM. Other accounts require an invitation to access a CRM workspace. AuthKit mode disables local password login, setup and password resets. Configure password recovery in WorkOS. Keep the settings in place after migration. Removing them locally would re-enable old password accounts.

Hosted branding is configured in the WorkOS dashboard; the applied Tellbase colors and CSS are recorded in `cloudflare/workos-branding.json`. The icon is `web/tellbase-icon.svg`. Management access (`workos auth login`) is separate from application sign-in. The current public test deployment uses the staging WorkOS environment; use production WorkOS credentials before a full launch.

**Google consent branding:** WorkOS's shared staging Google OAuth client displays WorkOS on Google's sign-in/consent screen. To display Tellbase, create a Google Cloud **Web application** OAuth client with **Tellbase** as the consent-screen app name, then configure its client ID and secret under WorkOS **Authentication → OAuth providers → Google → Your app's credentials**. Copy the Google redirect URI from that WorkOS dialog, not the application's `/auth/callback` URL. To replace the `workos.com` domain wording too, configure a WorkOS custom Google OAuth domain (such as `auth.tellbase.app`), verify the domain with Google, and add the exact custom redirect URI WorkOS provides. Keep existing redirect URIs until the new flow is tested. Publishing/verification requirements are controlled by Google. AuthKit CSS cannot rename Google's shared OAuth client. See [WorkOS Google OAuth setup](https://workos.com/docs/integrations/google-oauth). Do not commit OAuth client secrets.

## SEO and link previews

The homepage sends its title, description, canonical URL, Open Graph and Twitter card tags, and Organization/WebSite/SoftwareApplication JSON-LD in the initial HTML. `/og.jpg` serves the branded 1200×630 preview image. No pricing, ratings, social accounts or unimplemented capabilities are claimed in structured data. `/sitemap.xml` contains only the public homepage. Authentication, profiles, private apps, APIs and the original CRM/demo are excluded using crawler rules and `X-Robots-Tag`; private builder pages also carry a `noindex` meta tag. These directives are not access controls—authentication and owner checks still protect records. Social networks may cache an earlier preview until they refresh it.

## Cloudflare deployment with Wrangler

The default deployment is Cloudflare-native: a Worker serves `tellbase.app` and forwards to a named SQLite-backed Durable Object. `cloudflare/router.ts` registers the shared application handlers without Fastify's runtime compiler. `cloudflare/sqlite.ts` adapts shared SQL queries and runs migrations transactionally. No Docker or external PostgreSQL service is needed. Local PGlite data is separate and is never uploaded.

1. Run `npm ci`, `npm run check`, `npm test`, and `npm run deploy:check`.
2. Confirm the Cloudflare account with `npx wrangler whoami`. `wrangler.jsonc` defines the custom domain, storage binding, Nexus Auto, and HTTPS origin.
3. Create an untracked `.env.cloudflare.json` containing `FIREWORKS_API_KEY`, `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_OWNER_EMAIL`, and a separate random `WORKOS_COOKIE_PASSWORD` of at least 32 characters. Do not regenerate the cookie secret on routine deployments.
4. Register `https://tellbase.app/auth/callback` and logout URL `https://tellbase.app/` with WorkOS. For first deployment or credential rotation, run `npm run deploy -- --secrets-file .env.cloudflare.json`. For routine code changes run `npm run deploy`.
5. Verify `/health`, sign in, create records, and test a design edit. A new domain may take time to resolve through all DNS caches.

For local Worker testing, use `npx wrangler dev --local` with the five secrets in an untracked `.dev.vars`. The deployment currently uses one Durable Object for all users, with owner-filtered access; this is a test-scale architecture, not a sharded large-scale service. Cloudflare provides point-in-time recovery for SQLite-backed Durable Objects. No existing production data is replaced by a code deployment.

The earlier Container/PostgreSQL deployment remains available as an alternative via `wrangler.container.jsonc`, `cloudflare/container.ts`, and `cloudflare/secrets.example.json`; it requires Docker, persistent PostgreSQL, and a Workers Paid account.
