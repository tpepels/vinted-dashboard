# Reseller Dashboard

[![CI](https://github.com/tpepels/vinted-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/tpepels/vinted-dashboard/actions/workflows/ci.yml)

A self-hosted dashboard for second-hand sellers to manage inventory, track sales
and analyse marketplace performance. Built around Vinted, with a Chrome extension
for account synchronisation and optional integrations with other marketplaces.

## Features

- **Vinted sync:** listings, posting ages, views, favourites, followers, purchases and sales.
- **Favourites:** browse saved items, enrich their details, and copy or export item information with photos.
- **Inventory:** track physical stock, SKUs, acquisition costs, conditions and storage locations across marketplaces.
- **Analytics:** revenue, listing performance and sales history.
- **Stock intake:** barcode and ISBN scanning, manual entry and optional AI-assisted listing preparation from photos.
- **Import and export:** CSV, TSV and XLSX, with import previews and reusable column mappings.
- **Multi-channel selling:** connect supported marketplaces and cross-list from shared inventory.
- **Workspaces:** isolated data, member access and revocable browser credentials.

## Quick start

Requires Docker with Compose v2. Google Chrome is needed for Vinted sync.

```bash
git clone https://github.com/tpepels/vinted-dashboard.git
cd vinted-dashboard
cp .env.example .env
```

Set `PUBLIC_APP_URL` in `.env` to the actual address you will use in your
browser, including the port. For a LAN installation, use the server's IP
address, for example `http://192.168.1.10:5050`. Keep `COOKIE_SECURE=false`
for a local HTTP installation. Replace the example `APP_SECRET_KEY` before
the first start.

```bash
docker compose up -d --build
```

Open [http://localhost:5050](http://localhost:5050) or your configured server
address and register an account.

Listings are displayed from an in-memory cache on repeat visits and refreshed independently of favourites. No listing data is stored in persistent browser storage.

SQLite is the default database. Data is stored in `./data`. Compose starts
the web service and background worker; database migrations run automatically.
PostgreSQL is also supported.

See [Deployment](docs/deployment.md) for additional configuration, hosted
installations and migrating older databases.

## Connect Vinted

1. Open **Connections → Vinted** and download the Chrome extension.
2. Extract the ZIP to a permanent folder.
3. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**.
4. Choose the extracted folder.
5. Sign in to Vinted and use **Pair Chrome** in the dashboard to generate a code.
6. Enter the code in the extension popup and start a sync.

The bridge uses your signed-in Vinted session without exporting passwords or
raw cookies. Manual and automatic collection attempts share a two-hour minimum
interval, including failed attempts. Access restrictions trigger a 24-hour
pause. Favourite lists and retrieved details are saved incrementally.
Posting ages use verified Vinted evidence rather than the dashboard's
first-seen date. Detail enrichment uses bounded, sequential requests.

### Automatic extension updates

Available for standard Google Chrome on Linux and macOS with Python 3.9+.

1. Finish any active Vinted sync in all Chrome profiles sharing the extension.
2. Under **Connections → Vinted → Chrome extension updates**, download the one-time updater.
3. Run:

   ```bash
   python3 ~/Downloads/reseller-bridge-updater.py
   ```

4. Enter the existing extension folder and its ID from `chrome://extensions`.
5. For a private-network HTTP dashboard, confirm its exact origin, including the port.
6. Reload the existing extension once in every Chrome profile using that folder.

Automatic updates are enabled by default and checked on browser startup and
every 30 minutes. The dashboard also provides a manual update button.
Updates wait for active syncs, preserve pairing and keep a rollback backup
until the new version is verified.

HTTPS, localhost HTTP and explicitly trusted private IPv4 HTTP are supported.
On HTTP dashboards, Copy text uses a browser-compatible fallback; Copy item + photos opens a secure extension tab where you click Copy image. Plain HTTP does not authenticate the server or protect against network
tampering; only enable LAN HTTP updates on a trusted private network.

**Manual fallback:** overwrite the files in the original extension folder
with the latest ZIP, then click **Reload** in `chrome://extensions`.
Do not remove and reinstall the extension. If a broken update prevents the
extension from starting, a manual reload may also be needed after rollback.

## Marketplace integrations

| Marketplace | Supported functionality |
| --- | --- |
| Vinted | Browser-assisted inventory, favourites, orders and analytics |
| eBay | Active listing import and supported sold-out close operations |
| BIBLIO (retired) | Historical records only; no new automatic FTP uploads |
| WooCommerce, Shopify, Wix | Product/order import, cross-listing and supported stock/price operations |
| Etsy, BigCommerce, Squarespace | Listing and order import |
| Depop | Read-only import through the approved-partner Selling API |
| Vestiaire Collective | Manual listing drafts, photo ZIP export and confirmed listing/sale/removal tracking |

Configure available integrations in **Connections**. Write operations depend
on connector capabilities, account permissions and product types. The
dashboard shows available actions and preflight requirements.

Vestiaire: choose **Inventory → Cross-list → Vestiaire Collective**. Review the draft, download individual source photos and listing text, then submit in the Vestiaire seller app. Confirm submission and the live reference separately. Record actual sales and removals in the same panel. No remote marketplace calls or credential collection are performed; official API access must be approved separately.

Vinted is read-only: the bridge does not automatically publish, relist, like
or message on Vinted. BIBLIO is retired from normal selling workflows.

## Updating the server

From the repository directory:

```bash
bash scripts/upgrade.sh --compose-dir .
```

For a dashboard installed inside a larger Compose project, see
[Media-stack integration](docs/media-stack.md). For example:

```bash
cd ~/media-stack/vinted-dashboard
bash scripts/upgrade.sh --compose-dir ~/media-stack
```

The upgrade script pulls the latest changes, builds the services, creates a
pre-upgrade backup and runs readiness and worker checks. Add
`--live-connectors` for non-destructive connector smoke checks.

## Development

Python/FastAPI, SQLAlchemy/Alembic, vanilla JavaScript and a Manifest V3
Chrome extension. The workspace database is the runtime source of truth.

```bash
python -m pip install -r requirements.txt
python -m pytest -q
node --check app/product_static/app.js
node scripts/test_bridge_updater.js
```

Build an unpacked Chrome extension package for development:

```bash
python scripts/build_extension.py \
  --mode dev \
  --api-origin http://localhost:5050 \
  --output dist/reseller-chrome-bridge-dev.zip
```

CI runs Python and JavaScript regression tests, migration checks, extension
packaging and a Docker build. The Chrome manifest is the source of truth for
the extension version.

## Troubleshooting

```bash
docker compose ps
docker compose logs -f vinted-dashboard worker
curl http://localhost:5050/api/ready
```

Use **Settings → Diagnostics** for a redacted diagnostic bundle. Review it
before sharing, since listing titles and marketplace identifiers may appear.

## Documentation

- [Deployment and configuration](docs/deployment.md)
- [Architecture](docs/architecture.md)
- [Backup and restore](docs/backup-restore.md)
- [Media-stack integration](docs/media-stack.md)
- [Security and privacy](docs/security.md)
- [Chrome Web Store builds and releases](docs/chrome-web-store.md)
- [Additional technical documentation](docs/)
