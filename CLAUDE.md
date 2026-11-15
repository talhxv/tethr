# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm dev        # Start Vite dev server with HMR
pnpm build      # Production build to dist/
pnpm preview    # Serve production build locally
pnpm test       # node --test: the booking logic in lib/booking/
```

Tests use Node's built-in runner and cover only `lib/booking/` (slot rules, lead validation, the API against in-memory stand-ins). No linter or type checker is configured.

## Architecture

Vanilla JavaScript + Vite, no framework. ES Modules throughout (`"type": "module"` in package.json).

**Entry flow:** `index.html` → `src/main.js` → imports CSS and modules, builds DOM via template strings.

**Module pattern:** Components are plain JS modules with named exports (see `src/counter.js`). DOM construction happens in `main.js` using `innerHTML` with template literals; interactive behavior is wired up by querying the rendered DOM.

**Styling:** `src/style.css` uses CSS custom properties (`--text`, `--bg`, `--accent`, etc.) for theming. The site is light-only: `:root` sets `color-scheme: only light` and every HTML entry carries the matching meta tags, so there is no dark theme. Modern CSS nesting syntax is used throughout.

**Static assets:** Files in `public/` are served as-is (e.g. `public/icons.svg` for the SVG sprite). Images imported inside `src/` are processed by Vite.

**Vite config:** `vite.config.js` declares six HTML entries (`index.html`, `positions.html`, `apply.html`, `book.html`, `images.html`, `404.html`), a dev proxy for the Notion API (`/notion-api`, auth injected from `VITE_NOTION_TOKEN`), and a middleware serving the right `.html` for the clean URLs `/positions`, `/positions/<job-slug>`, `/apply`, `/book` and `/images`. In production, `vercel.json` rewrites `/positions`, `/apply`, and `/book` to their static files and `/positions/:slug` to `api/position-page.js`, which injects per-job SEO meta (swapping the `<!-- seo -->…<!-- /seo -->` block in `positions.html`) plus JobPosting JSON-LD before returning the same shell. `server.js` (the Docker deployment) mirrors the same routes, so a new clean URL or redirect has to be added in all three places. `/i/<name>.<ext>` and `/images` are among them (see Hosted images below).

**Book a Call:** `/book` (`book.html` → `src/book.js` → `src/components/book-call.js`) is the client lead form that replaced the Tally hand-off for "Hire talent". On submit it POSTs to `/api/lead`, which writes a row to the Notion leads database; the card then shows open times from `GET /api/availability` and books one with `POST /api/book` (a Google Calendar event with a Meet link). All server logic lives in `lib/booking/`; `api/lead.js`, `api/availability.js`, `api/book.js`, the booking routes in `server.js` and the `booking-api` middleware in `vite.config.js` are thin wrappers around it, and the Dockerfile copies `lib/` into the runtime image. `lib/booking/lead.js` is also imported by the form, so keep it free of secrets and I/O. Env vars, the Notion schema and the Google setup are in `booking-setup.md`. `pnpm dev` writes real rows to Notion when `.env` holds the leads database id; run with `BOOKING_MOCK=1` to use in-memory stand-ins instead. After a successful booking `/api/book` also emails the client a branded confirmation: the template is `lib/booking/email.js`, `lib/booking/mail.js` sends it through the Gmail API, its images are the PNGs in `public/email/`, and `node scripts/preview-booking-email.mjs` previews it. That email is the only one the client gets: the event is created with `sendUpdates: 'none'` so Google sends no invite of its own, and the email carries the calendar invite (`lib/booking/ics.js`, built from the event's iCalUID so RSVPs land on the Google event). If the email can't be sent, `/api/book` has Google send its invite after all. The form sends the chosen zone and clock style with the booking so the email shows the time the page did. With `BOOKING_MOCK=1` no mail is sent. Two hours before each call, `GET /api/reminders` emails the client a reminder in the confirmation's thread. Vercel Hobby can't run crons that often, so cron-job.org calls it every 10 minutes with `Authorization: Bearer $CRON_SECRET`. Its state lives in the event's private extended properties, so a call moved or cancelled in Google Calendar is handled without touching Notion.

The form is protected by Cloudflare Turnstile. The public site key is `TURNSTILE_SITE_KEY` in `lib/booking/captcha.js` (imported by the form, so nothing secret goes in that file); the secret is the `TURNSTILE_SECRET_KEY` env var, used only by `lib/booking/turnstile.js`. The check decides what a lead may do, not whether it is kept: a lead that fails or skips it is still saved, with Status `Unverified`, and `/api/book` refuses it. Enforcement needs both keys, and a secret that Cloudflare refuses is logged and treated as not enforced, so a setup mistake never blocks bookings. With `BOOKING_MOCK=1` the real keys are ignored and Cloudflare's test keys are used, which needs network access.

**Hosted images:** `/images` (`images.html` → `src/images.js`, its own `src/images.css`, noindex) is an internal page for putting images on `tethrhq.com/i/<name>.<png|jpg|gif>`, mostly for email signatures. It is unlocked with one shared password, the `IMAGES_PASSWORD` env var, sent as the `X-Images-Password` header on every `/api/images` call. `lib/images-api.js` holds the API (`GET` lists, `POST` takes `{ name, type, data }` with the image as base64, `DELETE ?file=`) and talks to Supabase Storage with `SUPABASE_SERVICE_ROLE_KEY`, which never leaves the server; `api/images.js`, the `/api/images` route in `server.js` (with its own 4mb JSON limit, registered before the global parser) and the `images-api` middleware in `vite.config.js` wrap it. The bytes live in the public `public-images` bucket of the HRMS's Supabase project, and the bucket is the only record: there is no table. Names are lowercase words joined by hyphens, one image per name whatever the extension, and an existing file is never overwritten. `/i/*` just forwards to the bucket (rewrite in `vercel.json`, route in `server.js`, dev proxy in `vite.config.js`), so a new upload needs no deploy. `lib/images.js` holds the shared rules and the bucket origin (repeated in `vercel.json`); the page imports it, so it stays free of secrets and I/O. Tests: `test/images.test.js`.
