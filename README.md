# LevelPrint CRM

A lightweight CRM for **LevelPrint**, an advertising production company in Tashkent (signage, banners, 3D letters, lightboxes, printing, installation). It covers the whole path of an order: a client calls, the call center registers a request, a sales manager calculates the price and sends a commercial offer, the client pays, the manager gets a ready **project template** (order sheet) for production, the client goes into the client base, and management takes the project through design, printing, assembly and installation until it is finished.

The interface is available in **Russian** and **Uzbek (Latin)**, has light and dark themes, and works on phones, tablets and laptops.

---

## Contents

- [Features](#features)
- [Order workflow](#order-workflow)
- [Roles and access](#roles-and-access)
- [Price calculation](#price-calculation)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Running locally](#running-locally)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [Data and backups](#data-and-backups)
- [Importing materials and the price list](#importing-materials-and-the-price-list)
- [Security](#security)
- [Development notes](#development-notes)

---

## Features

### Call center
- A form for incoming calls: phone, client type (**company** — then the company name is required and the name field becomes the contact person — or **private person** — then the name is required), client name, requested service (grouped drop-down with search), source (call, Telegram, Instagram, website, walk-in, other), operator comment and the responsible sales manager (required; only sales managers are listed).
- **Duplicate check:** when a phone number is typed, the form shows earlier requests for that number and fills in the client's name.
- The operator sees only a short list of requests: no prices, offers, payments or projects, and cannot open a request card.

### Requests (leads)
- A list with status tabs — **All** (first, opened by default), **New**, **In process**, **Awaiting payment** (including partly prepaid orders waiting for the rest), **Paid** (paid 100%) and **Lost** — plus a search, day/calendar filters, sorting by date, the "only mine" switch and the conversion rate.
- A request card with a big **Done** button at the bottom of each step (request → calculation → offer → payment). Pressing it saves the step and moves the request to the next one; on the payment step it creates the project.
- The request card has:
  - progress steps: *New → Manager called back → Offer sent (optional) → Client agreed, awaiting payment → Paid, project created*, or *Lost*;
  - client details with a one-tap **Call** button;
  - the manager's notes: order details, sizes and a call-back reminder (overdue reminders are highlighted);
  - a separate **Calculation** tab: materials from the database, items from the price list or manual lines, with a margin per project and per line; the **VAT 12%** switch sits in the totals, right above "Total to pay";
  - an optional **Commercial offer** tab (see below);
  - a separate **Payment** tab (opens when the client agrees): method (bank transfer, Click, Payme, Uzum Bank, or cash — no receipt needed), prepaid percentage (30%, 50%, 100% or custom) and the payment receipt (photo or PDF);
  - a history of every action and free comments.
- Closing a request as **Lost** requires a reason (too expensive, chose a competitor, timing, no longer relevant, unreachable, other) and a comment.

### Commercial offer (KP)
- **Optional.** A manager can prepare and send an offer, but a request can move to "Client agreed" and become a project without one.
- Generated from the request's calculation and the company's details.
- The manager edits only:
  - the **list of services** under "Dear client, <company or name>! LevelPrint offers you the following services:" (one service per line);
  - **photos** (shown under the heading "Project design" with the caption "Visualization") — one upload button, several photos at once; their size in the document is chosen automatically by the number of photos (one photo large, several smaller) so they fill the space without gaps;
  - the **price lines** — text, unit, quantity, unit price and sum; the unit, quantity and price columns can each be switched on or off. The sum is quantity × price when both are filled in, otherwise it is typed in or left empty. If sums are given, they must add up to the calculation subtotal (before VAT), otherwise the PDF and the next step are blocked;
  - the **prepayment** (30%, 50% or 100%; the remainder line disappears at 100%);
  - the **production time** (by default "5–10 days after the layout is approved");
  - the **project template** name shown next to the offer number (optional);
  - the **executor** and the **executor's phone** (by default taken from the company details).
- Everything else is fixed: the number (= request number), city, date, client, title (КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ / TIJORAT TAKLIFI), the totals — subtotal, VAT and amount due (always taken from the calculation), payment methods with bank details and QR codes, closing and the director's signature.
- Russian and Uzbek versions; texts can be translated automatically through Google Translate.
- Export to **PDF**, fitted onto a single A4 page. There is no print button.
- Payment block with bank details and Click/Payme QR codes.

### Project template (order sheet)
- When a manager closes a request (the client paid and the project is created), the **project template** of that request opens automatically. It is also available as a separate menu item with a searchable list.
- The template is a printable order sheet with the request code, filled in **automatically** from the request:
  - top: date, code (= request number) and the manager;
  - photos from the commercial offer (sized automatically by their number) and the payment receipt;
  - **Counterparty / Contact phone:** the client's name for a private person, or the company name and the contact person for a company; the phone in the next column;
  - **Material / Size:** the list of materials from the calculation, and next to each one the quantity with its unit (m², sheets, pcs…);
  - **Calculation:** each material on its own line with the unit price × quantity and the line total, then the total below the list (with VAT and the amount without VAT if VAT is on);
  - **Order cost / Advance** and the paid percentage and payment method.
- Save as an image (JPG). Receipts are shown on the sheet side by side, numbered in upload order.
- Sales managers see the templates of their own requests; management sees all.
- Above the sheet: how much is paid (red until 100%, green when fully paid) and a **second receipt** upload button once the first receipt is in. The second receipt is shown on the sheet next to the first one. The same block is in the order's payment tab.
- In the Russian interface requests are called **orders** (Заказы); in Uzbek — Buyurtmalar.
- Clicking an order in the list opens its current step (calculation, offer or payment). Orders not fully paid are marked red in the orders list, the template list and the payment tab.

### Projects
- Visible to **management only** (director, financial director, administrator). Sales managers and the call center do not see projects at all: in requests they get a link to the project template instead.
- A project is created **only from an approved request**: the client agreed, the payment method and percentage are set and the first receipt is uploaded. A commercial offer is not required. The project is created at once: its code is the request number (0001, or 0001-2 if taken) and its name is the service and the client.
- The request's calculation, margin, VAT and commercial offer are copied into the project and **locked**: the price and the offer cannot change in the project, and later edits of the offer in the request do not affect it.
- Tabs: calculation (read-only), payment, client, project info (address, map link, current location, description, photos) and commercial offer. The offer tab is always present; if no offer was prepared for the request, it says so.
- **Work stages:** Order accepted → Design → Print → Assembly → Installation → Done.
- **Project design (optional):** layouts are uploaded as images, PDF or **CorelDRAW (.cdr)** files of any size (large files are sent in parts). CorelDRAW files download under their original name.
- **Completion rules.** A project can be finished when:
  1. at least one photo of the finished result is uploaded;
  2. the project is paid in full (if the client prepaid less than 100%, the final receipt is uploaded in the project).
- Finished projects move to **Finished projects**, a gallery with result photos. Management can reopen a finished project.
- Menu badges (and a red dot on the phone menu button) show requests, projects and finished projects that appeared since the employee last opened that section; the number on the badge is how many are new. They go out when the section is opened and light up again when something new arrives; they refresh every 30 seconds.

### Calculator
- A standalone page for quick price calculations without a request or project: materials from the database, price-list items and manual lines, with margins and VAT, the same as in requests.
- The calculation is kept in the employee's browser (each employee has their own), can be printed and cleared.
- Visible to sales managers and management.

### Client base
- Visible to management only (director, financial director, administrator).
- A client appears here **as soon as an order is accepted** (the client paid and the project is created), not only after the project is finished.
- Name, phone (tap to call), Telegram, and the type: **company** or **private person**.
- Totals at the top: clients, orders, total amount and the amount actually paid.
- For each client: how many times they ordered, the total amount, the paid amount and the date of the last order. Tapping a client opens **all their orders**, each with the date, manager, service and amount, the **payment** (method, percentage, paid in full or partly, links to the receipts including the final one), the **commercial offer** (link and the date it was sent) and the **project** with its current stage.
- Clients are merged by phone number (the last 9 digits), so repeat orders appear under one client even if the number was typed differently.
- Search by name, company, phone, service or code; filter by client type.

### Materials and price list
- **Materials and services:** cost prices with categories, units, a category filter and sorting.
- **Price list:** ready-made client prices. No margin is added to them in calculations; VAT is.
- Smart search that understands both Cyrillic and Latin and forgives vowel typos ("аракал" finds "Orakal").

### Administration
- Employees: first and last name, phone, login, password, position, active/blocked status.
- Default margin and VAT rate.
- Company details used in documents (name, address, bank account, MFO, INN, OKED, director, executor), including Uzbek variants.
- Statistics.
- **Start from scratch:** a button that deletes all requests and projects (with their files). It requires typing the word УДАЛИТЬ, saves a backup copy of the database to `data/backup/` first, and keeps employees, materials, the price list and settings.

### Profile
- On first login every employee must fill in their profile (first name, last name, phone) before using the system.
- Profile photo and password change. The position is set only by the administrator.

---

## Order workflow

```
Client calls
   │
   ▼
Call center ── creates a request and assigns a sales manager
   │
   ▼
Request: New ──► In process ──► (Offer sent, optional) ──► Awaiting payment ──► Paid ──► Project
                    │                                │
                    └────────────► Lost (reason + comment) ◄─────────┘
                                                                         │
                                         ┌───────────────────────────────┤
                                         ▼                               ▼
                         Project template (order sheet)            Client base
                         for the sales manager

Project (management): Order accepted ─► Design ─► Print ─► Assembly ─► Installation ─► Done
                                                                    (result photo + full payment)
```

---

## Roles and access

Access is checked on the **server**. A closed section does not open even by a direct link, and the API returns `403`.

| Position | Sections |
|---|---|
| Administrator | Everything below plus the admin panel (staff accounts, company details, settings, backups, call service, clearing all orders). While there is no active administrator, management can open the panel |
| Director, Financial director, Administrator | Everything except the admin panel: projects, finished projects, project templates, client base; deleting any requests and projects (also won requests and finished projects); reopening finished projects |
| Sales manager | Orders (requests), project templates (of their own orders); calculations, offers, payments (first and second receipt), closing orders. No access to projects or the calculator |
| Call center operator | Call center and a short list of requests (no prices, offers, payments or projects; request cards do not open) |
| Supply manager, Printer, Worker | Materials and price list |

---

## Price calculation

For each line:

- `sum = quantity × price`
- `with margin = sum × margin` (the line's own margin, otherwise the project margin, ×3 by default)
- price-list items already contain the markup, so they are added **without** a margin

For the whole order:

- `VAT = (with margin) × VAT rate` (12% by default, can be switched off per request with the switch in the totals)
- `total = with margin + VAT`

---

## Tech stack

- **Node.js 22.13+** with **no external dependencies**. `npm install` is not needed.
- Built-in `node:http` server and the built-in **SQLite** database (`node:sqlite`).
- Frontend: plain JavaScript, HTML and CSS, without frameworks or a build step.
- PDF generation in the browser with `html2canvas` and `jsPDF`, stored locally in `public/vendor/`.
- Passwords are hashed with `scrypt`; sessions use random tokens in `HttpOnly`, `SameSite=Strict` cookies.

---

## Project structure

```
levelprint-crm/
├── server.js            # The whole backend: database schema and migrations, API routes, static files
├── package.json         # Start script and required Node.js version
├── start.bat            # Windows: start the server and open the browser
├── public/              # Frontend
│   ├── index.html
│   ├── app.js           # All screens: one view…() function per section, routing by location.hash
│   ├── i18n.js          # Russian and Uzbek texts
│   ├── styles.css       # Styles, dark theme, responsive layout
│   ├── payments/        # Click and Payme logos and QR codes
│   └── vendor/          # html2canvas, jsPDF
├── scripts/             # Import of materials and the price list, password reset (reset-password.js)
├── import/              # Source data for the import (JSON)
├── DEPLOY.md            # Step-by-step deployment to the ahost (cPanel) hosting, in Russian
└── data/                # Created automatically, not in git: database and uploaded files
```

---

## Running locally

1. Install **Node.js 22.13 or newer** from https://nodejs.org.
2. Start the server:
   - Windows: double-click `start.bat`, or run `npm.cmd start` in the project folder;
   - macOS / Linux: `npm start`.
3. Open http://localhost:3000.

On the first start, with an empty database, the site asks to create the first user, who becomes the administrator with full access. All other employees are added by the administrator in the admin panel; there is no public registration.

---

## Configuration

Environment variables (all optional):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port of the web server |
| `LP_DATA_DIR` | `./data` | Folder for the database and uploaded files |
| `LP_HTTPS` | — | Set to `1` when the site runs behind HTTPS: the session cookie gets the `Secure` flag |

Test run on an empty database:

```bash
LP_DATA_DIR=/tmp/lp-test PORT=3123 node server.js
```

---

## Deployment

Production runs on **ahost.uz** shared hosting (cPanel, *Setup Node.js App*) at https://levelprintcrm.uz. Step-by-step instructions in Russian are in [DEPLOY.md](DEPLOY.md).

To update the site:
1. Upload an archive with `server.js`, `package.json`, the `public/` and `scripts/` folders into the application folder.
2. Extract it; the `data/` folder is not touched.
3. Press **Restart** in *Setup Node.js App*.

Browsers pick up the new version automatically. The page is never cached, and `app.js`, `styles.css` and `i18n.js` are loaded with a content hash in the URL.

---

## Data and backups

- Everything is stored in `data/levelprint.db` (SQLite). Uploaded photos, receipts and design files are in `data/uploads/`.
- The `data/` folder is excluded from git. It contains employee logins and password hashes, so never publish it.
- **Automatic backup:** once a day (after 02:00 Tashkent time) the server saves the database and all uploaded files to `data/backup/copies/`. The last 14 daily and 5 manual copies are kept; the administrator can create and download them (`.tar`) in the admin panel.
- **Manual backup:** stop the application, copy the whole `data/` folder, then start the application again.
- The database schema updates itself on start. New tables and columns are added; existing ones are never removed.

---

## Importing materials and the price list

Both imports can be run repeatedly without creating duplicates:

```bash
node scripts/import-materials.js import/materials-2025-09-11.json
node scripts/import-pricelist.js import/pricelist.json
```

If a material with the same name already exists, the higher price is kept.

---

## Security

- Role-based access is checked on the server for every request.
- Requests that change data are accepted only as JSON (or as file uploads with a strict content type), which together with `SameSite=Strict` cookies protects against cross-site request forgery.
- Login: logins are case-insensitive; after 10 wrong passwords for one login from one address there is a 1-minute pause; known and unknown logins take the same time to answer. "Remember me" keeps the session for 30 days, otherwise until the browser closes (1 day max). Forgotten password: `node scripts/reset-password.js <login> <new password>`.
- Uploaded files are checked by type and content (for example, PDF and CorelDRAW signatures). PDFs open in a sandbox; CorelDRAW files are only downloaded.
- All user data is escaped before it is inserted into the page.
- Security headers: `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`.
- Static files are served only from `public/`; malformed URLs return `400` instead of stopping the server.

---

## Development notes

- **Backend:** add an API route with `route(method, '/api/...', handler)` in `server.js`. Schema changes are migrations at the top of the file (`hasColumn` + `ALTER TABLE`).
- **Access:** sections per position are defined in `SECTIONS` and `isFull()` in `server.js`, and in `has(section)` and `sectionOf()` in `public/app.js`. A new section must be added in both places.
- **Frontend:** each screen is a `view…()` function in `public/app.js`. Always escape data with `esc()`.
- **Texts:** add every new text to both `ru` and `uz` in `public/i18n.js`.
- **Layout breakpoints:** 1100 / 800 / 640 px. Tables with the `m-cards` class turn into cards on phones, with labels taken from `data-label`.

## Order details and the project template on phones

- The **Order details** card of a request: what was agreed, sizes, **production time** (1–30 days) and **installation** (yes/no). When installation is needed, the client's location is required. These values go into the project (notes and object address).
- The **project template** is always built in the desktop layout. On a phone it is shown scaled down as a whole, and **Save image** produces the same PNG picture as on a computer (on phones it opens the Share menu with "Save Image").
