const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const state = {
  me: null,
  view: "today",
  file: null,
  mapping: {},
  mappings: [],
  onboarding: null,
  inventoryItems: [],
  itemMarketplaceId: null,
  listings: [],
  vintedFavourites: [],
  favouriteSync: {},
  favouriteRowsShown: [],
  reconciliation: [],
  crossChannelActions: [],
  unlinkedSales: [],
  salesRows: [],
  editItemId: null,
  quickAssistant: null,
  quickAnalysisUsed: false,
  quickPhotoUrls: [],
  quickRequiredValues: {},
  connectorChannel: null,
  todayQueue: [],
  todayShowAll: false,
  stockIntakeQueue: [],
  stockIntakeRestored: false,
  stockWorkspaceKey: null,
  stockEnrichmentQueue: [],
  stockEnrichmentQueued: new Set(),
  stockEnrichmentActive: 0,
  stockAudioContext: null,
  biblioPublish: null,
  biblioActivity: null,
  biblioActivityExpanded: false,
  biblioPhotoExpanded: false,
  biblioRecoveryExpanded: false,
  biblioBookChoices: null,
  biblioCompareCheckedFile: null,
  biblioCompareResult: null,
  biblioPhotoTarget: "",
  biblioPhotoInspection: null,
  biblioPhotoError: "",
  biblioPhotoStep: "choose",
  biblioPhotoSelection: [],
  biblioPhotoConnectionChecked: false,
  biblioActivityTimer: null,
  biblioInventoryTimer: null,
  biblioPauseTimer: null,
  storeStockAuditTimer: null,
  biblioListingsTimer: null,
  crossList: null,
  connectors: [],
  marketplaceDevelopment: null,
  marketplaceSelected: "vinted",
  barcodeStream: null,
  barcodeTimer: null,
  barcodeDetector: null,
  barcodeBusy: false,
  barcodeMisses: 0,
  barcodeCameraLatch: null,
  barcodeCameraClearFrames: 0,
  browserLogs: [],
  diagnosticsTimer: null,
  diagnosticsDevConsole: false,
  diagnosticsRows: [],
  diagnosticsLevelFilter: new Set(["error"]),
};

const importFields = [
  "", "sku", "title", "category", "quantity", "condition", "cost", "price",
  "currency", "location", "notes", "barcode", "author", "isbn", "subtitle",
  "publisher", "edition", "binding", "language", "publish_date",
  "publication_year", "pages", "publication_place", "first_edition", "signed",
  "dust_jacket_present", "dust_jacket_condition", "dust_jacket_description",
  "illustrator", "keywords", "catalog_1", "catalog_2", "catalog_3", "catalog_4",
  "catalog_5", "catalog_6", "catalog_7", "catalog_8",
  "brand", "size", "colour", "material", "measurements",
];

const connectorSchemas = {
  biblio: {
    title: "BIBLIO",
    help: "Enter your BIBLIO FTP credentials. BIBLIO uses FTPS or FTP, not SFTP. Both switches save immediately. Saving them does not upload any listings. Disabling uploads after Vinted updates does not cancel manual uploads or queued photo follow-ups.",
    fields: [
      ["username", "BIBLIO FTP username", "", "text"],
      ["password", "BIBLIO FTP password", "", "password"],
      ["filename_prefix", "File name prefix (optional)", "reseller-dashboard", "text"],
      ["allow_plain_ftp", "Allow unencrypted FTP if secure FTPS fails (less secure - saves immediately)", "", "checkbox"],
      ["auto_sync", "Automatically upload after Vinted updates (saves immediately)", "", "checkbox"],
    ],
  },
  ebay: {
    title: "eBay",
    test: true,
    help: "Use either a current OAuth token, or refreshable OAuth credentials. Secrets are encrypted server-side.",
    fields: [
      ["oauth_token", "OAuth access token", "", "password"],
      ["client_id", "Client ID", "", "text"],
      ["client_secret", "Client secret", "", "password"],
      ["refresh_token", "Refresh token", "", "password"],
      ["site_id", "eBay site ID", "0", "text"],
      ["compatibility_level", "Trading API compatibility", "1477", "text"],
    ],
  },
  etsy: {
    title: "Etsy",
    help: "Official Open API v3. Save the app keystring, shared secret and Shop ID, then authorize with Etsy for read-only listings_r and transactions_r access. Manual tokens remain available as a fallback.",
    test: true,
    fields: [
      ["keystring", "App keystring", "", "text"],
      ["shared_secret", "App shared secret", "", "password"],
      ["shop_id", "Shop ID", "", "text"],
      ["oauth_token", "OAuth access token", "", "password"],
      ["refresh_token", "OAuth refresh token", "", "password"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
  woocommerce: {
    title: "WooCommerce",
    help: "WooCommerce REST API v3. For cross-listing, use a REST API key with read/write Products permission; orders remain read-only in the dashboard.",
    test: true,
    fields: [
      ["store_url", "Store URL", "https://shop.example.com", "url"],
      ["consumer_key", "Consumer key", "ck_…", "text"],
      ["consumer_secret", "Consumer secret", "cs_…", "password"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Store currency", "EUR", "text"],
    ],
  },
  shopify: {
    title: "Shopify",
    help: "GraphQL Admin API. Cross-listing needs write_products plus inventory/location access; imports and orders use read_products, read_inventory, read_locations and read_orders.",
    test: true,
    fields: [
      ["store_domain", "Store domain", "your-store.myshopify.com", "text"],
      ["access_token", "Admin API access token", "shpat_…", "password"],
      ["api_version", "Admin API version", "2026-10", "text"],
      ["order_days", "Order history days", "60", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
  bigcommerce: {
    title: "BigCommerce",
    help: "REST Management API. Use a store hash and OAuth access token with read-only Products and Orders permissions.",
    test: true,
    fields: [
      ["store_hash", "Store hash", "abc123", "text"],
      ["access_token", "OAuth access token", "", "password"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
  squarespace: {
    title: "Squarespace",
    help: "Squarespace Commerce APIs. Generate an API key with read-only Products, Inventory and Orders permissions, or use an OAuth access token.",
    test: true,
    fields: [
      ["access_token", "API key or OAuth access token", "", "password"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
  wix: {
    title: "Wix",
    help: "Wix REST APIs. Cross-listing needs Product write and Inventory write for the target site; catalog, inventory and order imports also need their read permissions.",
    test: true,
    fields: [
      ["site_id", "Site ID", "00000000-0000-0000-0000-000000000000", "text"],
      ["api_key", "API key", "", "password"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
  depop: {
    title: "Depop",
    help: "Private Depop Selling API. Direct seller integrations require Depop partner approval and a per-shop API key. This connector is read-only.",
    test: true,
    fields: [
      ["api_key", "Partner API key", "pak_…", "password"],
      ["environment", "Environment", "production", "text"],
      ["order_days", "Order history days", "365", "number"],
      ["currency", "Fallback currency", "EUR", "text"],
    ],
  },
};

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function money(value, currency) {
  if (value == null) return "—";
  const code = currency || "EUR";
  const formatters = money.formatters ??= new Map();
  if (!formatters.has(code)) formatters.set(code, new Intl.NumberFormat(undefined, {
    style: "currency", currency: code,
  }));
  return formatters.get(code).format(Number(value) / 100);
}

function formattedRevenueTotals(totals, saleCount, currency) {
  if (!Array.isArray(totals) || !totals.length) {
    return Number(saleCount || 0) ? "—" : money(0, currency);
  }
  return totals.map(row => money(row.cents, row.currency)).join(" + ");
}

function lifetimeRevenue(summary) {
  return formattedRevenueTotals(
    summary.sales_all_time_totals, summary.sales_all_time_count, summary.currency);
}

function lifetimeCoverage(summary) {
  return Number(summary.sales_all_time_revenue_known_count || 0) + " of "
    + Number(summary.sales_all_time_count || 0) + " sale amounts known";
}

function revenueMetricCards(summary) {
  const totalCount = Number(summary.sales_all_time_count || 0);
  const knownCount = Number(summary.sales_all_time_revenue_known_count || 0);
  const status = totalCount === 0
    ? "No completed sales have been imported yet"
    : knownCount === 0
      ? "Sale amounts are missing from the imported order history"
      : lifetimeCoverage(summary) + " · completed sales across all marketplaces";
  return metric("Total revenue · all time", lifetimeRevenue(summary), status)
    + metric("Revenue · this year", money(summary.sales_ytd_cents, summary.currency),
      Number(summary.sales_ytd_revenue_known_count || 0) + " sale amounts known this year")
    + metric("Total completed sales", totalCount,
      "All marketplaces · cancelled and refunded excluded");
}

function periodRevenueMetricCards(summary) {
  const label = summary.period_label || "Selected period";
  const totalCount = Number(summary.sales_period_count || 0);
  const knownCount = Number(summary.sales_period_revenue_known_count || 0);
  const revenue = formattedRevenueTotals(
    summary.sales_period_totals, totalCount, summary.currency);
  const completeness = totalCount
    ? knownCount + " of " + totalCount + " sales with known amounts"
    : "No completed sales recorded in this period";
  return metric("Sales revenue · " + label, revenue, completeness)
    + metric("Completed sales · " + label, totalCount,
      "Cancelled/refunded excluded · all marketplaces")
    + metric("Average sale · " + label,
      knownCount && summary.sales_period_totals?.length === 1
        ? money(Math.round(summary.sales_period_totals[0].cents / knownCount),
          summary.sales_period_totals[0].currency)
        : "—",
      knownCount ? "Based on sales with a known amount" : "No priced sales");
}

async function showRevenueSummary(target, {period = null, isCurrent = () => true} = {}) {
  const node = $(target);
  node.innerHTML = '<p class="muted">Loading sales revenue…</p>';
  try {
    const endpoint = "/api/app/analytics"
      + (period ? "?period=" + encodeURIComponent(period) : "");
    const summary = await api(endpoint);
    if (!isCurrent()) return null;
    node.innerHTML = period ? periodRevenueMetricCards(summary) : revenueMetricCards(summary);
    return summary;
  } catch (error) {
    if (!isCurrent()) return null;
    node.innerHTML = '<article class="card metric"><span>Sales revenue</span>'
      + '<strong>Unavailable</strong><div class="sub">'
      + esc("Could not load revenue: " + error.message) + '</div></article>';
    return null;
  }
}

function when(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const formatter = when.formatter ??= new Intl.DateTimeFormat(undefined, {
    year:"2-digit",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hourCycle:"h23",
  });
  return formatter.format(date);
}

const tableNumberFormat = new Intl.NumberFormat();
const tableNumberParts = tableNumberFormat.formatToParts(12345.6);
const tableGroup = tableNumberParts.find((part) => part.type === "group")?.value || ",";
const tableDecimal = tableNumberParts.find((part) => part.type === "decimal")?.value || ".";

function parseSortableNumber(text) {
  let candidate = String(text || "").trim();
  if (!candidate || candidate === "—") return null;
  candidate = candidate
    .replace(/[\p{Sc}%]/gu, "")
    .replace(/\b(?:days?|day|d)\b/gi, "")
    .replace(/\s+/g, "");
  if (!/^[+\-]?\d[\d.,]*$/.test(candidate)) return null;
  if (tableGroup) candidate = candidate.split(tableGroup).join("");
  if (tableDecimal && tableDecimal !== ".") {
    candidate = candidate.replace(tableDecimal, ".");
  }
  const value = Number(candidate);
  return Number.isFinite(value) ? value : null;
}

function parseSortableDate(text) {
  const raw = String(text || "").trim();
  if (!raw || raw === "—") return null;

  const numeric = raw.match(/^(\d{1,4})\D(\d{1,2})\D(\d{1,4})(?:\D+(\d{1,2})[:.](\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (numeric) {
    const order = parseSortableDate.order ??= new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(2001, 10, 22))
      .filter((part) => ["year", "month", "day"].includes(part.type))
      .map((part) => part.type);
    if (order.length === 3) {
      const pieces = {
        [order[0]]: Number(numeric[1]),
        [order[1]]: Number(numeric[2]),
        [order[2]]: Number(numeric[3]),
      };
      if (pieces.year < 100) pieces.year += 2000;
      let hour = Number(numeric[4] || 0);
      const marker = String(numeric[7] || "").toUpperCase();
      if (marker === "PM" && hour < 12) hour += 12;
      if (marker === "AM" && hour === 12) hour = 0;
      const date = new Date(
        pieces.year,
        pieces.month - 1,
        pieces.day,
        hour,
        Number(numeric[5] || 0),
        Number(numeric[6] || 0),
      );
      if (!Number.isNaN(date.getTime())) return date.getTime();
    }
  }

  const direct = Date.parse(raw);
  return Number.isFinite(direct) ? direct : null;
}

function sortableCellValue(cell) {
  const explicit = cell?.dataset?.sortValue;
  if (explicit != null && explicit !== "") {
    const numeric = Number(explicit);
    return Number.isFinite(numeric)
      ? { kind: "number", value: numeric }
      : { kind: "text", value: explicit };
  }
  const text = cell?.innerText?.replace(/\s+/g, " ").trim() || "";
  if (!text || text === "—") return { kind: "empty", value: "" };
  const number = parseSortableNumber(text);
  if (number != null) return { kind: "number", value: number };
  const date = parseSortableDate(text);
  if (date != null) return { kind: "number", value: date };
  return { kind: "text", value: text.toLocaleLowerCase() };
}

function compareSortableValues(left, right, direction) {
  if (left.kind === "empty" && right.kind === "empty") return 0;
  if (left.kind === "empty") return 1;
  if (right.kind === "empty") return -1;
  let result;
  if (left.kind === "number" && right.kind === "number") {
    result = left.value - right.value;
  } else {
    result = String(left.value).localeCompare(String(right.value), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }
  return direction === "asc" ? result : -result;
}

function sortTableByHeader(header) {
  const table = header.closest("table");
  const body = table?.tBodies?.[0];
  const headerRow = header.parentElement;
  if (!table || !body || !headerRow || !tableColumnSortable(header)) return;
  const column = Array.from(headerRow.children).indexOf(header);
  if (column < 0) return;

  const direction = header.dataset.sortDirection === "asc" ? "desc" : "asc";
  Array.from(table.querySelectorAll("thead th")).forEach((cell) => {
    delete cell.dataset.sortDirection;
    cell.removeAttribute("aria-sort");
  });
  header.dataset.sortDirection = direction;
  header.setAttribute("aria-sort", direction === "asc" ? "ascending" : "descending");

  // Read each cell once before changing the DOM. innerText can trigger layout;
  // doing that during every sort comparison is unnecessarily expensive.
  const rows = Array.from(body.rows, row => ({row, value:sortableCellValue(row.cells[column])}));
  rows.sort((left, right) => compareSortableValues(left.value, right.value, direction));
  const fragment = document.createDocumentFragment();
  rows.forEach(({row}) => fragment.appendChild(row));
  body.appendChild(fragment);
}

document.addEventListener("click", (event) => {
  if (event.target.closest("a,button,input,select,textarea")) return;
  const header = event.target.closest("table thead th");
  if (!header || !header.textContent.trim() || !tableColumnSortable(header)) return;
  sortTableByHeader(header);
});

// Tables retain natural column sizes until a user resizes them. Resized widths
// are scoped to the view/table and ignored if the header structure changes.
const tableResizeSeen = new WeakSet();
const tableResizeWidths = new WeakMap();
const TABLE_MIN_COLUMN_WIDTH = 48;
const TABLE_MAX_COLUMN_WIDTH = 640;

function tableColumnSortable(header) {
  return header.dataset?.columnAlign !== "controls" && !["Actions","Details","Books","Total acquisition cost"].includes(header.textContent.trim());
}

function tableResizeKey(table) {
  const host = table.closest(".table-wrap");
  const scope = table.closest("[id]");
  if (!host || !scope) return null;
  const index = Array.from(scope.querySelectorAll("table")).indexOf(table);
  if (index < 0) return null;
  // Discard the old equal-width favourites layout, including saved overrides.
  const schema = scope.id === "favourites-table" ? "v3" : "v1";
  return "reseller:table-widths:" + schema + ":" + scope.id + ":" + index
    + (table.dataset?.layoutKey ? ":" + table.dataset.layoutKey : "");
}

function tableStoredWidths(key, labels) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    return saved && Array.isArray(saved.widths)
      && Array.isArray(saved.labels) && saved.labels.join("|") === labels.join("|")
      && saved.widths.length === labels.length
      && saved.widths.every(value => Number.isInteger(value)
        && value >= TABLE_MIN_COLUMN_WIDTH && value <= TABLE_MAX_COLUMN_WIDTH)
      ? saved.widths : null;
  } catch (_) {
    return null;
  }
}

function applyTableColumnWidths(table, widths) {
  if (!widths?.length) return;
  let group = table.querySelector(":scope > colgroup.table-resize-columns");
  if (!group) {
    group = document.createElement("colgroup");
    group.className = "table-resize-columns";
    table.insertBefore(group, table.firstChild);
  }
  group.replaceChildren(...widths.map(width => {
    const col = document.createElement("col");
    col.style.width = width + "px";
    return col;
  }));
  table.style.tableLayout = "fixed";
  table.style.width = "max(100%, " + widths.reduce((sum, width) => sum + width, 0) + "px)";
  tableResizeWidths.set(table, widths.slice());
  Array.from(table.tHead?.rows[0]?.cells || []).forEach((cell, i) => {
    const handle = cell.querySelector(".table-resize-handle");
    if (handle) handle.setAttribute("aria-valuenow", String(widths[i]));
  });
}

function resetTableColumnWidths(table, key) {
  table.querySelector(":scope > colgroup.table-resize-columns")?.remove();
  table.style.removeProperty("table-layout");
  table.style.removeProperty("width");
  tableResizeWidths.delete(table);
  try { localStorage.removeItem(key); } catch (_) { /* storage disabled */ }
  Array.from(table.tHead?.rows[0]?.cells || []).forEach(cell => {
    cell.querySelector(".table-resize-handle")?.removeAttribute("aria-valuenow");
  });
  const labels = Array.from(table.tHead?.rows[0]?.cells || [], cell => cell.textContent.replace(/\s+/g, " ").trim());
  const stable = stableTableWidths(table, labels);
  if (stable) applyTableColumnWidths(table, stable);
}

// Fixed baseline column widths keep long titles or missing values from
// reshaping adjacent rows. Users may still resize columns and save overrides.
const STABLE_TABLE_WIDTHS = {
  "inventory-table": {Select:48,Item:280,SKU:150,Category:120,Qty:75,Location:125,Cost:100,Ask:105,Margin:110,Channels:150,Status:100,Actions:160},
  "listings-table": {Listing:300,Marketplace:120,Status:108,Listed:138,Age:95,Favourites:100,Views:90,Price:110,Actions:168},
  "sales-table": {Date:148,Channel:115,Item:285,Person:170,Direction:105,Status:115,Amount:115,Books:190,"Total acquisition cost":240},
  "favourites-table": {Favourite:320,Price:92,Seller:145,Actions:164,Status:92,Favourites:100,"Listing age":115,Details:245},
};
const TABLE_ATTRIBUTE_WIDTHS = {
  author:170,isbn:135,publisher:165,subtitle:220,model:170,brand:140,
  pages:80,size:95,colour:105,publication_year:105,barcode:140,
  restoration_stage:135,measurements:180,authenticity_status:210,
};
function stableTableWidths(table, labels, {ignoreViewWidths = false} = {}) {
  const root = table.closest(".table-wrap");
  const widths = STABLE_TABLE_WIDTHS[root?.id];
  if (!widths) return null;
  if (table.dataset?.layoutKey) {
    const headers = Array.from(table.tHead?.rows[0]?.cells || []);
    let saved = null;
    try { if (!ignoreViewWidths) saved = JSON.parse(table.dataset.viewWidths || "null"); } catch (_) {}
    return headers.map((header, i) => {
      const key = header.dataset.columnKey || "base:" + (labels[i] || "Select");
      const explicit = saved?.[key];
      if (Number.isInteger(explicit) && explicit >= TABLE_MIN_COLUMN_WIDTH && explicit <= TABLE_MAX_COLUMN_WIDTH) return explicit;
      if (key.startsWith("base:")) return widths[key.slice(5)] || 145;
      const field = key.slice(5);
      return TABLE_ATTRIBUTE_WIDTHS[field] || (field.endsWith("_cents") ? 125 : 145);
    });
  }
  // Old tables without category metadata still use the same schema, but
  // an unrelated table with a different set of headers must not inherit it.
  if (!labels.length || (root?.id !== "listings-table" && labels.length !== Object.keys(widths).length)
      || labels.some(label => !Object.hasOwn(widths,label || "Select"))) return null;
  return labels.map(label => widths[label || "Select"]);
}

function activateResizableTable(table) {
  if (tableResizeSeen.has(table)) return;
  const row = table.tHead?.rows?.[0];
  const key = tableResizeKey(table);
  if (!row || !key || row.cells.length < 3 || (row.cells.length > 25 && !table.dataset?.layoutKey)
      || Array.from(row.cells).some(cell => cell.colSpan !== 1)
      || table.classList.contains("stock-scan-table")
      || table.classList.contains("editable-table")
      || (!table.dataset?.layoutKey && table.querySelector('tbody input:not([type="checkbox"]), tbody select, tbody textarea'))) return;
  tableResizeSeen.add(table);
  const headers = Array.from(row.cells);
  const labels = headers.map(cell => cell.textContent.replace(/\s+/g, " ").trim());
  table.classList.add("table-resizable");
  // Do not compress a dozen columns into a 600px-wide table. Keep enough
  // intrinsic space for labels and controls; only the table region scrolls.
  table.style.minWidth = Math.max(720, row.cells.length * 118) + "px";
  const container = table.closest(".table-wrap");
  if (container && !container.hasAttribute("tabindex")) {
    container.tabIndex = 0;
    container.setAttribute("aria-label", "Scrollable data table");
  }
  const saved = tableStoredWidths(key, labels);
  const stable = stableTableWidths(table, labels);
  if (stable) table.style.minWidth = "0px";
  if (saved || stable) applyTableColumnWidths(table, saved || stable);

  headers.forEach((header, column) => {
    if (labels[column] && tableColumnSortable(header) && !header.querySelector("a,button,input,select")) {
      header.classList.add("table-sortable");
      header.tabIndex = 0;
      header.setAttribute("aria-keyshortcuts", "Enter Space");
    }
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "table-resize-handle";
    handle.tabIndex = 0;
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-label", "Resize " + (labels[column] || "column " + (column + 1)));
    handle.setAttribute("aria-valuemin", String(TABLE_MIN_COLUMN_WIDTH));
    handle.setAttribute("aria-valuemax", String(TABLE_MAX_COLUMN_WIDTH));
    if (saved || stable) handle.setAttribute("aria-valuenow", String((saved || stable)[column]));
    handle.title = "Drag or use arrow keys to resize; double-click to reset";
    header.appendChild(handle);
    let drag = null;

    function currentWidths() {
      return tableResizeWidths.get(table)?.slice()
        || headers.map(cell => Math.min(TABLE_MAX_COLUMN_WIDTH,
          Math.max(TABLE_MIN_COLUMN_WIDTH, Math.round(cell.getBoundingClientRect().width))));
    }
    function changeWidth(widths, width) {
      widths[column] = Math.max(TABLE_MIN_COLUMN_WIDTH,
        Math.min(TABLE_MAX_COLUMN_WIDTH, Math.round(width)));
      applyTableColumnWidths(table, widths);
    }
    function saveWidths() {
      try {
        const widths = tableResizeWidths.get(table);
        if (widths) localStorage.setItem(key, JSON.stringify({labels, widths}));
      } catch (_) { /* storage disabled */ }
    }
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || window.matchMedia("(max-width: 900px), (pointer: coarse)").matches) return;
      event.stopPropagation();
      event.preventDefault();
      const widths = currentWidths();
      drag = {startX: event.clientX, startWidth: widths[column], widths,
        pointerId: event.pointerId};
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add("is-resizing-columns");
    });
    handle.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      changeWidth(drag.widths, drag.startWidth + event.clientX - drag.startX);
    });
    function finish(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag = null;
      document.body.classList.remove("is-resizing-columns");
      saveWidths();
    }
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      const widths = currentWidths();
      changeWidth(widths, widths[column] + direction * (event.shiftKey ? 40 : 12));
      saveWidths();
    });
    handle.addEventListener("dblclick", event => {
      event.preventDefault();
      event.stopPropagation();
      resetTableColumnWidths(table, key);
    });
  });
}

// A narrow content area (including a laptop with an open sidebar) deserves
// legible row cards. Keep the actual table DOM, cells, checkboxes, links and
// buttons, so existing selection, sorting and marketplace handlers still work.
const mobileCardTableIds = new Set([
  "inventory-table", "listings-table", "sales-table", "favourites-table",
  "vinted-categories", "vinted-sold-stock",
  "vinted-efficiency", "analytics-listings",
]);
const mobileCardSeen = new WeakSet();

function activateMobileCardTable(table) {
  if (mobileCardSeen.has(table)) return;
  const scope = table.closest("#" + [...mobileCardTableIds].join(", #"));
  if (!scope || !table.tHead?.rows?.length || !table.tBodies?.[0]) return;
  const headerRow = table.tHead.rows[0];
  const headers = Array.from(headerRow.cells);
  if (!headers.length || headers.some(cell => cell.colSpan !== 1)) return;
  mobileCardSeen.add(table);
  const labels = headers.map(cell => cell.textContent.replace(/\s+/g, " ").trim());
  const kind = scope.id === "inventory-table" ? "inventory"
    : scope.id === "listings-table" ? "listings"
    : scope.id === "sales-table" ? "sales"
    : scope.id === "favourites-table" ? "favourites" : "analytics";
  table.classList.add("mobile-cards");
  table.dataset.mobileKind = kind;
  table.closest(".table-wrap")?.classList.add("mobile-card-host");
  Array.from(table.tBodies[0].rows).forEach(row => {
    Array.from(row.cells).forEach((cell, index) => {
      cell.dataset.label = labels[index] || "";
      if (!cell.dataset.columnKey) cell.dataset.columnKey = "base:" + (labels[index] || "Select");
    });
  });

  // Header sorting becomes a visible control when headers are visually
  // hidden in card mode. Listings already has its own sorting toolbar.
  const controls = document.createElement("div");
  controls.className = "mobile-table-tools";
  if (kind !== "listings" && kind !== "favourites") {
    const label = document.createElement("label");
    label.className = "mobile-table-sort";
    const caption = document.createElement("span");
    caption.textContent = "Sort rows";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Sort table rows");
    const initial = document.createElement("option");
    initial.value = "";
    initial.textContent = "Choose a column";
    select.appendChild(initial);
    headers.forEach((header, index) => {
      if (!labels[index] || !tableColumnSortable(header) || header.querySelector("a, input, select")) return;
      for (const direction of ["asc", "desc"]) {
        const option = document.createElement("option");
        option.value = index + ":" + direction;
        option.textContent = labels[index] + (direction === "asc" ? " · ascending" : " · descending");
        select.appendChild(option);
      }
    });
    select.addEventListener("change", () => {
      if (!select.value) return;
      const [column, direction] = select.value.split(":");
      const header = headers[Number(column)];
      if (!header) return;
      header.dataset.sortDirection = direction === "asc" ? "desc" : "asc";
      sortTableByHeader(header);
    });
    label.append(caption, select);
    controls.appendChild(label);
  }
  if (kind === "inventory") {
    const label = document.createElement("label");
    label.className = "mobile-table-select-all";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "inventory-mobile-select-all";
    checkbox.setAttribute("aria-label", "Select all visible inventory items");
    checkbox.addEventListener("change", () => {
      const original = table.querySelector("#inventory-select-all");
      if (original) {
        original.checked = checkbox.checked;
        original.dispatchEvent(new Event("change", {bubbles: true}));
      }
    });
    const caption = document.createElement("span");
    caption.textContent = "Select all";
    label.append(checkbox, caption);
    controls.appendChild(label);
    const syncSelection = () => {
      const boxes = Array.from(table.querySelectorAll(".inventory-select"));
      checkbox.checked = boxes.length > 0 && boxes.every(box => box.checked);
      checkbox.indeterminate = boxes.some(box => box.checked) && !checkbox.checked;
      const original = table.querySelector("#inventory-select-all");
      if (original) { original.checked = checkbox.checked; original.indeterminate = checkbox.indeterminate; }
    };
    table.addEventListener("change", event => {
      if (event.target.matches(".inventory-select, #inventory-select-all")) queueMicrotask(syncSelection);
    });
    syncSelection();
  }
  if (controls.childElementCount) table.parentNode.insertBefore(controls, table);
}

const tableRenderCache = new WeakMap();
function replaceStableTable(selector, html, {preserveSelection = false} = {}) {
  const host = $(selector);
  if (!host) return false;
  if (tableRenderCache.get(host) === html) return false;

  const oldTable = host.querySelector("table");
  const sortHeader = oldTable?.querySelector("thead th[data-sort-direction]");
  const sortIndex = sortHeader
    ? Array.from(sortHeader.parentElement.cells).indexOf(sortHeader) : -1;
  const sortDirection = sortHeader?.dataset.sortDirection || null;
  const sortKey = sortHeader?.dataset.columnKey || null;
  const oldLayoutKey = oldTable?.dataset.layoutKey;
  const selected = preserveSelection
    ? new Set(Array.from(host.querySelectorAll(".inventory-select:checked"))
      .map(input => input.dataset.id)) : null;
  const left = host.scrollLeft;
  const top = host.scrollTop;
  host.innerHTML = html;
  tableRenderCache.set(host, html);

  if (selected?.size) {
    host.querySelectorAll(".inventory-select").forEach(box => {
      box.checked = selected.has(box.dataset.id);
    });
  }
  const nextTable = host.querySelector("table");
  if (nextTable) {
    // Establish the fixed widths and responsive labels synchronously.
    // Waiting for the MutationObserver would display an auto-sized table
    // for a frame before the columns jump to their final positions.
    activateResizableTable(nextTable);
    activateMobileCardTable(nextTable);
  }
  const nextHeader = sortKey
    ? Array.from(nextTable?.tHead?.rows?.[0]?.cells || []).find(cell => cell.dataset.columnKey === sortKey)
    : nextTable?.tHead?.rows?.[0]?.cells?.[sortIndex];
  if (sortDirection && nextHeader && oldLayoutKey === nextTable?.dataset.layoutKey) {
    // sortTableByHeader toggles the header direction before sorting.
    nextHeader.dataset.sortDirection = sortDirection === "asc" ? "desc" : "asc";
    sortTableByHeader(nextHeader);
  }
  host.scrollLeft = left;
  host.scrollTop = top;
  return true;
}

function startResponsiveTables() {
  const root = document.querySelector("main");
  if (!root) return;
  const activate = table => {
    if (!table.isConnected || !table.closest(".table-wrap")) return;
    activateResizableTable(table);
    activateMobileCardTable(table);
  };
  root.querySelectorAll(".table-wrap table").forEach(activate);
  const observer = new MutationObserver(records => {
    const added = new Set();
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      if (node.matches("table")) added.add(node);
      // Ignore rows and ordinary controls; they cannot contain a top-level
      // data table. Sorting or toggling a disclosure must not rescan all views.
      if (!node.matches("tr,td,th,col,colgroup,button,input,select,option"))
        node.querySelectorAll(".table-wrap table, table").forEach(table => added.add(table));
    }
    added.forEach(activate);
  });
  observer.observe(root, {childList: true, subtree: true});
}

document.addEventListener("keydown", event => {
  if (event.target.tagName !== "TH" || !event.target.classList.contains("table-sortable")
      || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  sortTableByHeader(event.target);
});
startResponsiveTables();

function redactClientText(value) {
  return String(value ?? "")
    .replace(/(authorization:\s*(?:bearer|basic)\s+)\S+/gi, "$1[REDACTED]")
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replace(/\b(password|passwd|secret|token|api[_-]?key|client[_-]?secret|refresh[_-]?token|access[_-]?token)(\s*[=:]\s*)([^\s,;]+)/gi, "$1$2[REDACTED]");
}

function diagnosticLog(level, event, detail = "") {
  const row = {
    at: new Date().toISOString(),
    level: String(level || "info").toLowerCase(),
    event: redactClientText(event),
    detail: redactClientText(detail),
  };
  state.browserLogs.push(row);
  if (state.browserLogs.length > 1000) state.browserLogs.splice(0, state.browserLogs.length - 1000);
}

window.addEventListener("error", (event) => {
  diagnosticLog("error", "browser.error", event.message || "Unhandled browser error");
});
window.addEventListener("unhandledrejection", (event) => {
  diagnosticLog("error", "browser.unhandledrejection", event.reason?.message || event.reason || "Unhandled promise rejection");
});

const originalConsoleError = console.error.bind(console);
const originalConsoleWarn = console.warn.bind(console);
console.error = (...args) => {
  diagnosticLog("error", "console.error", args.map(redactClientText).join(" "));
  originalConsoleError(...args);
};
console.warn = (...args) => {
  diagnosticLog("warn", "console.warn", args.map(redactClientText).join(" "));
  originalConsoleWarn(...args);
};

function csrf() {
  if (state.me?.csrf_token) return state.me.csrf_token;
  const hit = document.cookie.split("; ").find((value) => value.startsWith("reseller_csrf="));
  return hit ? decodeURIComponent(hit.split("=")[1]) : "";
}

let flashTimer = null;
function flash(message, error = false) {
  clearTimeout(flashTimer);
  $("#flash").innerHTML = message
    ? '<div class="flash ' + (error ? "error" : "") + '">' + esc(message) + "</div>"
    : "";
  if (message) flashTimer = setTimeout(() => { $("#flash").innerHTML = ""; }, error ? 10000 : 4500);
}

let resellerSessionEpoch = 0;
async function api(url, options = {}) {
  const epoch = resellerSessionEpoch;
  const headers = Object.assign({}, options.headers || {});
  const method = String(options.method || "GET").toUpperCase();
  const path = (() => {
    try { return new URL(url, window.location.origin).pathname; } catch { return String(url); }
  })();
  if (options.method && !["GET", "HEAD"].includes(options.method)) {
    headers["X-CSRF-Token"] = csrf();
  }
  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const started = performance.now();
  if (!path.startsWith("/api/app/diagnostics/logs")) diagnosticLog("info", "api.request", method + " " + path);
  let response;
  try {
    response = await fetch(url, Object.assign(
      { credentials: "same-origin" },
      options,
      { headers },
    ));
  } catch (error) {
    diagnosticLog("error", "api.network_error", method + " " + path + " · " + (error?.message || error));
    throw error;
  }
  if (epoch !== resellerSessionEpoch) throw new Error("Session changed");
  const type = response.headers.get("content-type") || "";
  const body = type.includes("application/json") ? await response.json() : await response.text();
  if (epoch !== resellerSessionEpoch) throw new Error("Session changed");
  const duration = Math.round(performance.now() - started);
  if (!path.startsWith("/api/app/diagnostics/logs")) {
    diagnosticLog(response.ok ? "info" : "error", "api.response", method + " " + path + " · HTTP " + response.status + " · " + duration + "ms");
  }
  if (!response.ok) {
    throw new Error(body?.detail || body || ("HTTP " + response.status));
  }
  if (!["GET", "HEAD"].includes(method) && path.startsWith("/api/app/") && !["/api/app/reseller/calculate","/api/app/reseller/bundle"].includes(path) && !path.startsWith("/api/app/reseller/table-preferences/")) invalidateListingFeeds();
  return body;
}

function metric(label, value, sub) {
  return '<article class="card metric"><span>' + esc(label) + "</span><strong>"
    + esc(value) + "</strong>" + (sub ? '<div class="sub">' + esc(sub) + "</div>" : "")
    + "</article>";
}

function authScreen(which) {
  if (state.diagnosticsTimer) {
    clearInterval(state.diagnosticsTimer);
    state.diagnosticsTimer = null;
  }
  $("#auth").classList.remove("hidden");
  $("#shell").classList.add("hidden");
  $("#login").classList.toggle("hidden", which === "register");
  $("#register").classList.toggle("hidden", which !== "register");
}

function appScreen() {
  $("#auth").classList.add("hidden");
  $("#shell").classList.remove("hidden");
}

function renderBillingLock(info) {
  const banner = $("#billing-lock");
  const billing = info || {};
  if (!billing.enabled || !billing.read_only) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    return;
  }
  banner.innerHTML =
    '<div><strong>Workspace is read-only.</strong><span>'
    + esc(billing.reason || "Subscription action is required.")
    + " Status: " + esc(billing.status || "unknown") + '.</span></div>'
    + '<button id="billing-lock-settings" class="btn" type="button">Billing settings</button>';
  banner.classList.remove("hidden");
  $("#billing-lock-settings").onclick = () => selectView("settings");
}

async function init() {
  try {
    const previousIdentity = state.me?.user?.id + ":" + state.me?.workspace?.id;
    state.me = await api("/api/auth/me");
    if (previousIdentity !== state.me?.user?.id + ":" + state.me?.workspace?.id) {
      resellerSessionEpoch++;
      globalThis.ResellerTools?.resetSession();
      clearListingFeeds();
      analyticsLoadSequence++;
      reviewListingId=null; reviewRows=[]; reviewHistorySequence++;
      sellerWorkflowSequence++; sellerWorkflowData={shipping:[],preparation:[]};
      $("#listing-history-card")?.classList.add("hidden");
      if ($("#listing-intervention-form")) $("#listing-intervention-form").reset();
      renderSellerWorkflows();
    }
    const workspaceKey = state.me?.workspace?.id || state.me?.workspace?.slug || "default";
    if (state.stockWorkspaceKey !== workspaceKey) {
      resetStockIntakeRuntime();
      state.stockWorkspaceKey = workspaceKey;
    }
    appScreen();
    $("#app-name").textContent = state.me.app_name;
    $("#auth-name").textContent = state.me.app_name;
    $("#workspace-name").textContent = state.me.workspace.name;
    $("#bridge-version-page").textContent = "Bridge v" + (state.me.bridge_version || "unknown");
    renderBillingLock(state.me.billing);
    const params = new URLSearchParams(window.location.search);
    if (params.get("connector") === "etsy" && params.get("oauth")) {
      await selectView("connector-etsy", {historyMode:"replace"});
      if (params.get("oauth") === "connected") flash("Etsy authorization completed.");
      else if (params.get("oauth") === "denied") flash("Etsy authorization was not granted.", true);
      window.history.replaceState({}, "", window.location.pathname + "#/connectors/etsy");
    } else {
      await selectView(routeFromHash(), {historyMode:"none"});
    }
  } catch {
    resellerSessionEpoch++;
    globalThis.ResellerTools?.resetSession();
    clearListingFeeds();
    state.me = null;
    authScreen("login");
  }
}

$("#show-register").onclick = () => authScreen("register");
$("#show-login").onclick = () => authScreen("login");

$("#login").onsubmit = async (event) => {
  event.preventDefault();
  $("#auth-error").textContent = "";
  try {
    await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
    });
    await init();
  } catch (error) {
    $("#auth-error").textContent = error.message;
  }
};

$("#register").onsubmit = async (event) => {
  event.preventDefault();
  $("#register-error").textContent = "";
  try {
    await api("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
    });
    await init();
  } catch (error) {
    $("#register-error").textContent = error.message;
  }
};

$("#logout").onclick = async () => {
  resellerSessionEpoch++;
  globalThis.ResellerTools?.resetSession();
  try { await api("/api/auth/logout", { method: "POST" }); } catch {}
  resetStockIntakeRuntime();
  state.stockWorkspaceKey = null;
  clearListingFeeds();
  state.me = null;
  authScreen("login");
};

const connectorPageChannels = [
  "vinted", "ebay", "etsy", "woocommerce",
  "shopify", "bigcommerce", "squarespace", "wix", "depop", "vestiaire",
];
const connectorPageViews = new Set(connectorPageChannels.map(channel => "connector-" + channel));
function relocateConnectorPanels() {
  // Keep the one existing form and its event listeners; don't duplicate IDs.
  $("#connector-page-settings").appendChild($("#connector-config"));
  $("#connector-page-biblio-compare").appendChild($("#biblio-compare-panel"));
  $("#connector-page-vinted").appendChild($("#paired-browsers-panel"));
}
relocateConnectorPanels();

// Small, reusable task navigation. All forms, controls, and charts retain their
// original DOM nodes; switching sections never rebuilds or resets user input.
const workspaceTabState = {};
const commonPageViews = new Set(["today","inventory","sourcing","listings","sales","finance","analytics","connections","settings"]);
const legacyWorkspaceRoutes = {reconcile:["inventory","match"],imports:["settings","files"],"sales/costs":["finance","costs"],"analytics/finance":["finance","overview"],"listings/favourites":["sourcing","favourites"]};
function activateWorkspaceTab(group, tab, {load: shouldLoad=true, history=true}={}) {
  if(group==="sales"&&tab==="costs"){group="finance";tab="costs";}
  if(group==="analytics"&&tab==="finance"){group="finance";tab="overview";}
  if(group==="listings"&&tab==="favourites"){group="sourcing";tab="favourites";}
  const bar = $('[data-workspace-tabs="' + group + '"]');
  if (!bar) return false;
  const selected = bar.querySelector('[data-workspace-tab="' + tab + '"]');
  if (!selected) return false;
  const changed=workspaceTabState[group]!==tab;
  workspaceTabState[group] = tab;
  if (group === "finance") {
    const card = $("#purchase-cost-card");
    if (card) card.classList.toggle("hidden", tab !== "costs");
  }
  if (group === "connector" && tab === "photos") {
    const photos = $("#connector-page-photos .biblio-photos-panel");
    if (photos) {
      photos.open = true;
      state.biblioPhotoExpanded = true;
      loadBiblioPhotoChoices().catch(() => {});
    }
  }
  if (group === "connector" && currentConnectorPage() === "biblio") {
    const postings = $("#biblio-dashboard-postings-panel");
    const comparison = $("#biblio-compare-panel");
    if (tab === "books" && postings) {
      postings.open = true;
      if (state.biblioDashboardPostings == null) {
        loadBiblioDashboardPostings().catch(error => {
          $("#biblio-postings-content").textContent = "Could not load books: " + error.message;
        });
      }
    }
    if (tab === "compare" && comparison) comparison.open = true;
  }
  if (group === "connector" && tab === "activity") {
    const activity = $("#connector-page-activity");
    if (activity) activity.open = true;
  }
  if (group === "connections" && tab === "activity" && state.view === "connections") {
    const activity = $("#marketplace-operations-panel");
    if (activity) activity.open = true;
    refreshMarketplaceOperations().catch(() => {
      $("#marketplace-operations-list").textContent = "Activity unavailable. Try Refresh history.";
    });
  }
  bar.querySelectorAll("[data-workspace-tab]").forEach(button => {
    const active = button === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    if (!button.id) button.id = "tab-" + group + "-" + button.dataset.workspaceTab;
    const panel = document.getElementById(button.getAttribute("aria-controls"));
    if (panel) panel.setAttribute("aria-labelledby", button.id);
  });
  $$("[data-workspace-panel]").forEach(panel => {
    if (!panel.dataset.workspacePanel.startsWith(group + ":")) return;
    panel.classList.toggle("hidden", panel.dataset.workspacePanel !== group + ":" + tab);
  });
  if (changed && state.view===group && commonPageViews.has(group)) {
    if(history)window.history.pushState({}, "", window.location.pathname+window.location.search+hashForView(group)+"/"+tab);
    if(shouldLoad)load(group);
  }
  return true;
}
$$("[data-workspace-tabs]").forEach(bar => {
  const group = bar.dataset.workspaceTabs;
  const tabs = Array.from(bar.querySelectorAll("[data-workspace-tab]"));
  tabs.forEach((button, index) => {
    button.onclick = () => activateWorkspaceTab(group, button.dataset.workspaceTab);
    button.onkeydown = event => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const visibleTabs = tabs.filter(tab => !tab.classList.contains("hidden"));
      const position = visibleTabs.indexOf(button);
      const indexNext = event.key === "Home" ? 0
        : event.key === "End" ? visibleTabs.length - 1
        : (position + (event.key === "ArrowRight" ? 1 : -1) + visibleTabs.length) % visibleTabs.length;
      const next = visibleTabs[indexNext];
      activateWorkspaceTab(group, next.dataset.workspaceTab);
      next.focus();
    };
  });
  activateWorkspaceTab(group, workspaceTabState[group] || tabs[0]?.dataset.workspaceTab,{load:false,history:false});
});

// Advanced filters must advertise when a hidden filter is active; otherwise
// a listing can disappear with no visible explanation.
const optionalFilterGroups = [
  ["#inventory-more-filters", ["#inventory-cost"], "More filters", "#inventory-reset"],
  ["#listing-more-filters",
    ["#listing-interest","#listing-duplicate","#listing-price-min","#listing-price-max"],
    "More filters: favourites, duplicates and price", "#listing-reset"],
  ["#sales-more-filters", ["#sales-state","#sales-channel"], "More filters", "#sales-reset"],
];
function updateOptionalFilterSummaries() {
  optionalFilterGroups.forEach(([selector, fields, title]) => {
    const panel = $(selector);
    if (!panel) return;
    const active = fields.filter(id => String($(id)?.value || "").trim() !== "").length;
    const summary = panel.querySelector("summary");
    if (summary) summary.textContent = title + (active
      ? " · " + active + " active" : "");
    panel.classList.toggle("has-active-filter", active > 0);
  });
}
optionalFilterGroups.forEach(([selector, fields, , reset]) => {
  const panel = $(selector);
  if (panel) {
    fields.forEach(id => {
      const field = $(id);
      if (!field) return;
      field.addEventListener("input", updateOptionalFilterSummaries);
      field.addEventListener("change", updateOptionalFilterSummaries);
    });
  }
  const resetButton = $(reset);
  if (resetButton) resetButton.addEventListener("click", () =>
    queueMicrotask(updateOptionalFilterSummaries));
});
updateOptionalFilterSummaries();

function currentConnectorPage(view = state.view) {
  return connectorPageViews.has(view) ? view.slice("connector-".length) : null;
}
function routeFromHash() {
  const raw = (window.location.hash || "").slice(1);
  const path = raw.startsWith("/") ? raw.slice(1) : raw;
  if (path.startsWith("connectors/")) {
    const view = "connector-" + path.slice("connectors/".length);
    return connectorPageViews.has(view) ? view : "connections";
  }
  const [page,tab]=path.split("/");
  if (legacyWorkspaceRoutes[page]) return page;
  if (commonPageViews.has(page)) return tab ? page+"/"+tab : page;
  return "today";
}
function hashForView(view) {
  const connector = currentConnectorPage(view);
  return connector ? "#/connectors/" + connector : "#/" + view;
}
// Local, dependency-free outline icons; accessible names remain on buttons.
const navIcons = {
  today:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-12 5 2 2 4-4"/>',
  inventory:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',
  sourcing:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  listings:'<path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="8" cy="8" r="1"/>',
  sales:'<path d="M3 5h12v12H3zm12 5h4l3 4v3h-7"/><circle cx="7" cy="19" r="2"/><circle cx="18" cy="19" r="2"/>',
  finance:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 8h18m-6 4h6v5h-6z"/>',
  analytics:'<path d="M3 3v18h18M7 16v-5m5 5V7m5 9v-8"/>',
  connections:'<path d="M3 9l2-5h14l2 5M3 9v3a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0V9M5 15v6h14v-6M9 21v-6h6v6"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M10 3h4l1 3 3 1 3 3v4l-3 3-3 1-1 3h-4l-1-3-3-1-3-3v-4l3-3 3-1z"/>'
};
$$(".nav").forEach((button) => {
  const view = button.dataset.view;
  const label = button.textContent.trim();
  const icon = navIcons[view] || navIcons.settings;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = '<span class="nav-short" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+icon+'</svg></span><span class="nav-text">' + esc(label) + '</span>';
  button.onclick = () => selectView(view);
});

function setSidebarCollapsed(collapsed, persist = true) {
  const shell = $("#shell");
  shell.classList.toggle("sidebar-collapsed", Boolean(collapsed));
  const connectionsNav = $('.nav[data-view="connections"]');
  if (connectionsNav && currentConnectorPage()) {
    connectionsNav.classList.add("active");
  }
  const toggle = $("#sidebar-toggle");
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.setAttribute("aria-label", collapsed ? "Expand navigation" : "Collapse navigation");
  toggle.title = collapsed ? "Expand navigation" : "Collapse navigation";
  if (persist) {
    try { window.localStorage.setItem("reseller-sidebar-collapsed", collapsed ? "1" : "0"); }
    catch { /* Private browsing may restrict storage. */ }
  }
}
try {
  const remembered = window.localStorage.getItem("reseller-sidebar-collapsed");
  setSidebarCollapsed(window.matchMedia("(max-width: 900px)").matches || remembered === "1", false);
} catch {
  setSidebarCollapsed(window.matchMedia("(max-width: 900px)").matches, false);
}
$("#sidebar-toggle").onclick = () =>
  setSidebarCollapsed(!$("#shell").classList.contains("sidebar-collapsed"), !window.matchMedia("(max-width: 900px)").matches);
const compactNavigationMedia = window.matchMedia("(max-width: 900px)");
compactNavigationMedia.addEventListener?.("change", event => {
  if (event.matches) setSidebarCollapsed(true, false);
  else {
    try { setSidebarCollapsed(window.localStorage.getItem("reseller-sidebar-collapsed") === "1", false); }
    catch { setSidebarCollapsed(false, false); }
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && compactNavigationMedia.matches) setSidebarCollapsed(true, false);
});
document.addEventListener("click", event => {
  if (compactNavigationMedia.matches && !event.target.closest("#app-sidebar")) setSidebarCollapsed(true, false);
});
window.addEventListener("popstate", () => {
  const view = routeFromHash();
  if (state.me) selectView(view, {historyMode:"none"});
});

async function selectView(view, {historyMode = "push", tab = null} = {}) {
  const alias=legacyWorkspaceRoutes[tab?view+"/"+tab:view];
  if(alias){[view,tab]=alias;}
  else if(view.includes("/")){[view,tab]=view.split("/");}
  if (!commonPageViews.has(view) && !connectorPageViews.has(view)) view = "today";
  const channel = currentConnectorPage(view);
  if (state.connectorChannel && state.connectorChannel !== channel) {
    state.connectorChannel = null;
    $("#connector-config").classList.add("hidden");
  }
  if (window.matchMedia("(max-width: 900px)").matches
      && !$("#shell").classList.contains("sidebar-collapsed")) {
    setSidebarCollapsed(true, false);
  }
  if(commonPageViews.has(view)){
    const bar=$('[data-workspace-tabs="'+view+'"]');
    if(bar){
      const available=Array.from(bar.querySelectorAll("[data-workspace-tab]")).map(b=>b.dataset.workspaceTab);
      if(!available.includes(tab))tab=historyMode==="none"?available[0]:(workspaceTabState[view]||available[0]);
      if(!available.includes(tab))tab=available[0];
    }
  }
  const route=hashForView(view)+(tab && commonPageViews.has(view)?"/"+tab:"");
  if (historyMode !== "none" && window.location.hash !== route) {
    window.history[historyMode === "replace" ? "replaceState" : "pushState"](
      {}, "", window.location.pathname + window.location.search + route);
  }
  if (view !== "inventory" && state.storeStockAuditTimer) {
    clearTimeout(state.storeStockAuditTimer);
    state.storeStockAuditTimer = null;
  }
  if (view !== "inventory" && state.barcodeStream) stopBarcodeCamera();
  if (view !== "settings" && state.diagnosticsTimer) {
    clearInterval(state.diagnosticsTimer);
    state.diagnosticsTimer = null;
  }
  if (channel && state.view !== view) activateWorkspaceTab("connector", "overview");
  state.view = view;
  $$(".nav").forEach((button) => {
    const exact = button.dataset.view === view;
    const parentActive = Boolean(channel) && button.dataset.view === "connections";
    button.classList.toggle("active", exact || parentActive);
    if (exact || parentActive) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $$(".view").forEach((section) => section.classList.toggle(
    "active", section.id === (channel ? "connector-detail" : view)));
  $("#shell").classList.toggle("connector-focused", Boolean(channel));
  $("#page-title").textContent = channel
    ? (channel === "vinted" ? "Vinted" : connectorSchemas[channel]?.title || channel)
    : $('.nav[data-view="' + view + '"]').getAttribute("aria-label");
  if(tab) activateWorkspaceTab(view,tab,{load:false,history:false});
  await load(view);
}

async function load(view) {
  try {
    if (view === "today") await today();
    else if (view === "inventory") {
      if(workspaceTabState.inventory==="match")await reconcile();
      else if(workspaceTabState.inventory==="prep")await loadSellerWorkflows();
      else await inventory();
    } else if (view === "sourcing") {
      if(workspaceTabState.sourcing==="favourites")await loadFavouriteFeed();
      else await globalThis.ResellerTools?.loadSourcing(workspaceTabState.sourcing);
    } else if (view === "listings") {
      if(workspaceTabState.listings==="review")await loadListingReview();
      else await listings();
    } else if (view === "sales") {
      if(workspaceTabState.sales==="shipping")await loadSellerWorkflows();
      else await sales();
    } else if(view==="finance"){
      if(workspaceTabState.finance==="costs")await loadAcquisitionCosts();
      else await globalThis.ResellerTools?.loadFinance();
    } else if (view === "analytics") await analytics();
    else if (view === "connections" || currentConnectorPage(view)) await connections();
    else if (view === "settings") {
      if(workspaceTabState.settings==="files")await imports();else await settings();
    }
  } catch (error) {
    flash(error.message, true);
  }
}

async function today() {
  const [todayData, analyticsData, onboardingData, connectorData] = await Promise.all([
    api("/api/app/today"),
    api("/api/app/analytics"),
    api("/api/app/onboarding"),
    api("/api/app/connectors"),
  ]);
  state.onboarding = onboardingData;
  renderOnboarding(onboardingData);

  const activeInventory = Number(analyticsData.active_inventory || 0);
  const pricedCount = Number(analyticsData.priced_inventory_count || 0);
  const marginCount = Number(analyticsData.margin_inventory_count || 0);
  const queue = (Array.isArray(todayData.work_queue) ? todayData.work_queue : [])
    .filter(row => row.channel !== "biblio" && row.view !== "connector-biblio"
      && row.stock_action?.channel !== "biblio");
  state.todayQueue = queue;

  $("#today-metrics").innerHTML =
    metric("Active inventory", activeInventory)
    + metric(
      "Current asking value",
      pricedCount ? money(analyticsData.inventory_ask_cents, analyticsData.currency) : "—",
      pricedCount + " of " + activeInventory + " priced"
    )
    + metric(
      "Total sales revenue",
      lifetimeRevenue(analyticsData),
      lifetimeCoverage(analyticsData) + " · all time"
    )
    + metric(
      "Potential margin",
      marginCount ? money(analyticsData.inventory_potential_margin_cents, analyticsData.currency) : "—",
      marginCount
        ? marginCount + " item" + (marginCount === 1 ? "" : "s") + " with cost + ask"
        : "Add acquisition costs to calculate margin"
    );

  renderTodaySourceStatus((connectorData.connectors || []).filter(row => row.channel !== "biblio"));
  renderTodayWorkQueue(queue, queue.length);
}

function todayWorkControls(row) {
  if (row.kind === "stock_action" && row.stock_action) {
    return crossChannelActionControls(row.stock_action);
  }
  const controls = [];
  if (row.url) {
    controls.push('<a class="btn" target="_blank" rel="noreferrer" href="' + esc(row.url) + '">Open listing</a>');
  }
  if (row.view) {
    controls.push(
      '<button class="btn primary today-nav" type="button" data-view="' + esc(row.view)
      + '" data-kind="' + esc(row.kind || "") + '" data-target="' + esc(row.target_id || row.listing_id || "") + '">' + esc(row.label || "Open") + "</button>"
    );
  }
  if(row.next_stage)controls.unshift('<button type="button" class="btn primary" data-quick-workflow="'+esc(row.kind)+'" data-id="'+esc(row.target_id)+'" data-stage="'+esc(row.next_stage)+'">'+esc(row.next_stage==="packed"?"Pack":row.next_stage==="dispatched"?"Dispatch":row.next_stage==="ready"?"Ready to list":"Inspected")+'</button>');
  if(row.can_dismiss)controls.push('<button type="button" class="btn" data-dismiss-task="'+esc(row.id)+'">Dismiss</button>');
  if (row.can_snooze) controls.push('<button class="btn" type="button" data-snooze-task="'+esc(row.id)+'">Tomorrow</button>');
  return controls.join("");
}

function todayPriorityBand(row) {
  const priority = Number(row?.priority || 0);
  if (priority >= 105) return "urgent";
  if (priority >= 90) return "attention";
  return "opportunity";
}


function relativeTimestamp(value) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return hours + "h ago";
  const days = Math.floor(hours / 24);
  return days + "d ago";
}

function renderTodaySourceStatus(connectors) {
  const rows = (connectors || [])
    .filter((row) => row.group !== "files" && row.channel !== "manual" && row.channel !== "biblio")
    .filter((row) => row.configured || row.operational)
    .sort((a, b) => String(a.display_name || a.channel).localeCompare(String(b.display_name || b.channel)));

  const needsAttention = rows.filter(row => {
    if (!row.operational) return true;
    if (!row.last_synced_at) return false;
    const age = Date.now() - Date.parse(row.last_synced_at);
    return Number.isFinite(age) && age > 7 * 86400000;
  }).length;
  const overview = $("#today-sources-overview");
  if (overview) overview.textContent = rows.length
    ? needsAttention
      ? needsAttention + " source" + (needsAttention === 1 ? "" : "s") + " need attention"
      : rows.length + " connected source" + (rows.length === 1 ? "" : "s")
    : "No marketplace connected";

  $("#today-source-status").innerHTML = rows.length
    ? rows.map((row) => {
      const synced = relativeTimestamp(row.last_synced_at);
      const syncTime = row.last_synced_at ? new Date(row.last_synced_at).getTime() : null;
      const ageHours = Number.isFinite(syncTime) ? Math.max(0, (Date.now() - syncTime) / 3600000) : null;
      let status = "No update yet";
      let dot = "warn";
      if (!row.operational) {
        status = "Check connection";
        dot = "error";
      } else if (ageHours != null && ageHours <= 24) {
        status = "Updated today";
        dot = "ok";
      } else if (ageHours != null && ageHours <= 168) {
        status = "Updated this week";
        dot = "ok";
      } else if (ageHours != null) {
        status = "Check last update";
        dot = "warn";
      }
      const detail = row.operational
        ? (synced ? "Last update " + synced : "Connected - no update yet")
        : (row.note || "Connection needs attention");
      return '<div class="source-row"><span class="source-dot ' + dot + '"></span>'
        + '<div class="source-copy"><strong>' + esc(row.display_name || row.channel)
        + '</strong><span>' + esc(detail) + '</span></div>'
        + '<span class="source-state">' + esc(status) + '</span></div>';
    }).join("")
    : '<div class="source-empty">No marketplace source is connected yet.</div>';
}

function todayWorkRow(row) {
  return '<div class="work-row work-' + esc(row.kind || "general") + '">'
    + '<div class="work-copy"><div class="work-heading"><strong>' + esc(row.title)
    + '</strong></div><p>' + esc(row.detail || "") + '</p></div>'
    + '<div class="actions compact">' + todayWorkControls(row) + "</div></div>";
}

function renderTodayWorkQueue(rows, total) {
  const queue = Array.isArray(rows) ? rows : [];
  const visible = state.todayShowAll ? queue : queue.slice(0, 5);
  $("#today-work-count").textContent = total
    ? total + " task" + (total === 1 ? "" : "s")
    : "Clear";

  if (!queue.length) {
    $("#today-actions").innerHTML =
      '<p class="today-clear">No tasks need attention.</p>';
  } else {
    const definitions = [
      ["urgent", "Urgent"],
      ["attention", "Needs attention"],
      ["opportunity", "Opportunities"],
    ];
    let html = definitions.map(([band, label]) => {
      const fullGroup = queue.filter((row) => todayPriorityBand(row) === band);
      const group = visible.filter((row) => todayPriorityBand(row) === band);
      if (!group.length) return "";
      return '<div class="work-group"><div class="work-group-title"><span>' + esc(label)
        + '</span><span>' + fullGroup.length + '</span></div>'
        + group.map(todayWorkRow).join("") + "</div>";
    }).join("");
    if (!state.todayShowAll && queue.length > visible.length) {
      html += '<div class="work-more"><button id="today-show-all" class="btn" type="button">Show all '
        + queue.length + " tasks</button></div>";
    } else if (state.todayShowAll && queue.length > 5) {
      html += '<div class="work-more"><button id="today-show-less" class="btn" type="button">Show top 5</button></div>';
    }
    $("#today-actions").innerHTML = html;
  }

  $$(".today-nav").forEach((button) => {
    button.onclick = async () => {
      const view = button.dataset.view;
      if (button.dataset.kind === "source" && globalThis.ResellerTools) { await globalThis.ResellerTools.openSource(button.dataset.target); return; }
      if (button.dataset.kind==="price_drop") { await selectView("sourcing",{tab:"favourites"}); document.querySelector('[data-reseller-action="assess"][data-id="'+CSS.escape(button.dataset.target)+'"]')?.click();return; }
      if (button.dataset.kind === "duplicates" && globalThis.ResellerTools) { await globalThis.ResellerTools.openDuplicates(); return; }
      if (["shipping","prep","listing"].includes(button.dataset.kind)) {
        const mode = button.dataset.kind === "prep" ? "prep" : button.dataset.kind === "listing" ? "review" : "shipping";
        await openSellerWorkflow(mode,button.dataset.target);
        return;
      }
      await selectView(view);
      if (button.dataset.kind === "open_sales" && view === "sales") {
        activateWorkspaceTab("sales","shipping");
        $("#shipping-filter").value="dispatched";
        await loadSellerWorkflows();
      }
      if (button.dataset.kind === "purchase_cost" && view === "sales") {
        await selectView("finance",{tab:"costs"});
        renderPurchaseCostSuggestions();
        $("#purchase-cost-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  });
  const showAll = $("#today-show-all");
  if (showAll) {
    showAll.onclick = () => {
      state.todayShowAll = true;
      renderTodayWorkQueue(state.todayQueue, state.todayQueue.length);
    };
  }
  const showLess = $("#today-show-less");
  if (showLess) {
    showLess.onclick = () => {
      state.todayShowAll = false;
      renderTodayWorkQueue(state.todayQueue, state.todayQueue.length);
      $(".today-work")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }
  bindCrossChannelButtons(today);
}

function onboardingStep(label, done, detail) {
  return '<div class="onboarding-step ' + (done ? "done" : "") + '"><strong>'
    + (done ? "✓ " : "○ ") + esc(label) + '</strong>'
    + (detail ? '<span>' + esc(detail) + '</span>' : "") + "</div>";
}

function renderOnboarding(data) {
  const card = $("#onboarding-card");
  card.classList.toggle("hidden", Boolean(data.completed));
  if (data.completed) return;
  $("#onboarding-category").value = data.steps?.choose_category ? data.primary_category : "";
  const connected = [
    ...(data.connected_channels || []),
    ...(data.vinted_bridge_paired && !(data.connected_channels || []).includes("vinted") ? ["vinted"] : []),
  ];
  $("#onboarding-steps").innerHTML =
    onboardingStep("Choose inventory category", Boolean(data.steps?.choose_category), data.primary_category)
    + onboardingStep("Load stock", Boolean(data.steps?.stock_loaded), data.inventory_count + " item" + (data.inventory_count === 1 ? "" : "s"))
    + onboardingStep("Connect marketplace", Boolean(data.steps?.marketplace_connected), connected.join(", ") || "not connected")
    + onboardingStep("Review duplicate stock matches", Boolean(data.steps?.matches_reviewed),
      data.reconciliation_count ? data.reconciliation_count + " suggestion" + (data.reconciliation_count === 1 ? "" : "s") : "clear");
}

$("#onboarding-category").onchange = async () => {
  const value = $("#onboarding-category").value;
  if (!value) return;
  try {
    await api("/api/app/onboarding", {
      method: "PUT",
      body: JSON.stringify({ primary_category: value }),
    });
    await today();
  } catch (error) {
    flash(error.message, true);
  }
};

$("#onboarding-finish").onclick = async () => {
  try {
    await api("/api/app/onboarding", {
      method: "PUT",
      body: JSON.stringify({ completed: true }),
    });
    await today();
  } catch (error) {
    flash(error.message, true);
  }
};

$("#onboarding-import").onclick = async () => {
  await selectView("inventory");
  openStockIntake();
};
$("#onboarding-connect").onclick = () => selectView("connections");
$("#onboarding-reconcile").onclick = () => selectView("reconcile");

$$(".today-shortcut").forEach((button) => {
  button.onclick = async () => {
    await selectView(button.dataset.view);
    if (button.dataset.action === "add-stock") {
      activateWorkspaceTab("inventory", "items");
      $("#add-stock")?.click();
    }
  };
});
$("#today-open-connections").onclick = async () => {
  await selectView("connections");
  activateWorkspaceTab("connections", "marketplaces");
};

function crossChannelActionControls(row) {
  const open = row.listing?.url
    ? '<a class="btn" target="_blank" rel="noreferrer" href="' + esc(row.listing.url) + '">Open listing</a>'
    : "";
  if (row.needs_reopen) {
    // Stock was restored after the listing was closed. Never claim that
    // reopening happened automatically: it requires an explicit remote check.
    return open + '<span class="error">Stock available: reopen this listing on the marketplace and verify its status.</span>';
  }
  if (row.status === "attention") {
    return open + '<button class="btn stock-ack" data-id="' + esc(row.id) + '">Mark handled</button>';
  }
  if (row.status === "error") {
    return open + '<button class="btn stock-retry" data-id="' + esc(row.id) + '">Retry</button>';
  }
  return open;
}

function bindCrossChannelButtons(after) {
  $$(".stock-ack").forEach((button) => {
    button.onclick = async () => {
      if (!window.confirm("Confirm that you checked the marketplace and closed this listing yourself? "
        + "Marking it handled does not make any changes on the marketplace.")) return;
      try {
        await api("/api/app/cross-channel-actions/" + button.dataset.id + "/acknowledge", { method: "POST" });
        flash("Manual close marked handled.");
        await after();
      } catch (error) { flash(error.message, true); }
    };
  });
  $$(".stock-retry").forEach((button) => {
    button.onclick = async () => {
      try {
        await api("/api/app/cross-channel-actions/" + button.dataset.id + "/retry", { method: "POST" });
        flash("Remote close queued again.");
        await after();
      } catch (error) { flash(error.message, true); }
    };
  });
}

function selectedInventoryIds() {
  return $$(".inventory-select:checked").map((box) => box.dataset.id);
}

function updateInventorySelection() {
  const ids = selectedInventoryIds();
  $("#inventory-selected").textContent = ids.length + " selected";
  $("#bulk-edit").disabled = ids.length === 0;
  $("#bundle-open")?.classList.toggle("hidden", ids.length === 0);
  const all = $("#inventory-select-all");
  if (all) {
    const boxes = $$(".inventory-select");
    all.checked = boxes.length > 0 && ids.length === boxes.length;
    all.indeterminate = ids.length > 0 && ids.length < boxes.length;
  }
}

function itemMarketplaceStatusLabel(listing) {
  if (listing.channel === "biblio") {
    return {
      matches: "Matches last BIBLIO inventory download",
      differs: "Details differ from the BIBLIO download",
      stale: "Changed since last BIBLIO check",
      compared: "Found in BIBLIO; details not compared",
      not_verified: "Not yet verified on BIBLIO",
    }[listing.verification] || "Not independently checked";
  }
  if (["woocommerce", "shopify", "wix"].includes(listing.channel)) {
    return {
      stock_checked: "Stock matched at the last check",
      stock_mismatch: "Stock differs - review before updating",
      stock_stale: "Dashboard stock changed - check again",
      not_checked: "Stock not yet checked",
    }[listing.verification] || "Marketplace stock has not been checked";
  }
  return "Imported or linked; current remote publication not independently verified";
}

function itemMarketplaceOperationText(op) {
  if (!op) return "No tracked operation yet";
  const status = {
    queued:"Waiting", running:"In progress",
    succeeded:"Completed locally", needs_verification:"Sent; remote check needed",
    failed:"Failed", attention:"Needs your attention", cancelled:"Cancelled",
  };
  return (op.verification === "remote_verified" && op.status === "succeeded"
    ? "Verified on marketplace" : (status[op.status] || op.status))
    + (op.completed_at ? " · " + when(op.completed_at) : "");
}

function itemContentComparisonMarkup(listing, comparison, currency) {
  const panel = comparison?.listings?.find(row => row.listing_id === listing.listing_id);
  if (!panel) return "";
  const live = panel.source === "previous_live_check";
  const fresh = live && panel.checked_at && Number.isFinite(Date.parse(panel.checked_at))
    && Date.now() >= Date.parse(panel.checked_at)
    && Date.now() - Date.parse(panel.checked_at) <= 300000;
  const fields = panel.fields || [];
  const differences = fields.filter(row => row.status === "differs").length;
  const choices = fields.filter(row => panel.can_check_live && row.writable && row.status === "differs" && fresh);
  const details = fields.map(row => {
    const marker = row.status === "match" ? "Matches"
      : row.status === "differs" ? "Different"
      : row.status === "unknown" ? "Not recorded" : "No master value";
    const master = row.master == null ? "Not provided"
      : row.key === "price" ? money(Number(row.master), currency) : row.master;
    const remote = row.marketplace == null ? "Not recorded"
      : row.key === "price" ? money(Number(row.marketplace), currency) : row.marketplace;
    return '<div class="item-content-row ' + (row.status === "differs" ? 'different' : '') + '">'
      + '<div class="item-content-field">'
      + '<strong>' + esc(row.label) + '</strong>'
      + '<span>' + esc(marker) + '</span></div>'
      + '<div class="item-content-pair">'
      + '<div><small>Inventory</small><p>' + esc(master) + '</p></div>'
      + '<div><small>' + (live ? 'WooCommerce at last check' : 'Last imported snapshot')
      + '</small><p>' + esc(remote) + '</p></div></div>'
      + (choices.some(choice => choice.key === row.key)
        ? '<label class="item-content-choice"><input class="item-content-select" type="checkbox" value="'
          + esc(row.key) + '"> Update ' + esc(row.label.toLowerCase()) + '</label>'
        : '') + '</div>';
  }).join("");
  return '<details class="item-content-tools"'
    + (live && differences ? ' open' : '') + '>'
    + '<summary>Compare listing details'
    + (differences ? ' · ' + differences + ' different' : '') + '</summary>'
    + '<p class="item-content-provenance">'
    + (live ? 'Last live WooCommerce check' + (panel.checked_at ? ' · ' + esc(when(panel.checked_at)) : '')
      : 'Saved listing data only · not verified on the marketplace')
    + '</p>'
    + '<p class="muted">Compare title, description and book details. Missing values are not treated as differences.</p>'
    + '<div class="item-content-fields">' + details + '</div>'
    + (panel.can_check_live
      ? '<div class="actions"><button class="btn item-content-check" data-channel="woocommerce" type="button">Check current WooCommerce details</button>'
        + (choices.length
          ? '<button class="btn primary item-content-update" type="button" disabled>'
            + 'Update selected fields…</button>' : '') + '</div>'
      : '<p class="muted">This channel is comparison-only; there is no supported content editing adapter.</p>')
    + (panel.can_check_live && !fresh
      ? '<p class="muted">A fresh live check (within five minutes) is required before editing.</p>' : '')
    + '</details>';
}

function renderItemMarketplacePanel(data) {
  const item = data.item || {};
  const listings = (data.listings || []).filter(row => row.channel !== "biblio");
  const operations = (data.operations || []).filter(row => row.channel !== "biblio");
  const closing = (data.closure_actions || []).filter(action =>
    action.channel !== "biblio"
    && (action.needs_reopen || ["attention", "error", "running", "queued"].includes(action.status)));
  const comparison = data.content_comparison || null;
  $("#item-marketplaces-title").textContent = "Marketplace listings · " + (item.title || "this item");
  const reviewCount = listings.filter(listing =>
    listing.attention || ["differs", "stale", "stock_mismatch", "stock_stale"].includes(listing.verification)
    || ["price_mismatch", "price_stale"].includes(listing.price_verification)
  ).length;
  const rows = listings.map(listing => {
    const store = ["woocommerce", "shopify", "wix"].includes(listing.channel);
    const priceType = listing.channel === "shopify" ? "Base price"
      : listing.channel === "wix" ? "Actual price" : "Regular price";
    const attention = listing.attention
      || ["differs", "stale", "stock_mismatch", "stock_stale"].includes(listing.verification)
      || ["price_mismatch", "price_stale"].includes(listing.price_verification);
    const verified = !attention && ["matches", "stock_checked"].includes(listing.verification);
    const statusText = (listing.can_check_woocommerce_close || listing.can_check_shopify_close) ? "Sold-out follow-up"
      : attention ? "Needs review" : verified ? "Last check matched" : "Not verified";
    const errors = [listing.photo_error, listing.last_operation?.error].filter(Boolean);
    const stockText = listing.verification === "stock_mismatch"
      ? "Different quantities" : listing.verification === "stock_checked"
      ? "Matched at last check" : listing.verification === "stock_stale"
      ? "Check may be outdated" : "Not checked";
    const priceText = {
      price_checked: "Matched at last check", price_mismatch: "Different prices",
      price_stale: "Check may be outdated", not_checked: "Not checked",
    }[listing.price_verification] || "Not checked";
    const actions = (listing.can_inspect_photos
        ? '<button class="btn item-marketplace-photos" type="button" data-book="'
          + esc(listing.external_id) + '">Check or resend book photos</button>' : "")
      + (listing.channel === "biblio"
        ? '<button class="btn item-biblio-remove-local" type="button" data-book="'
          + esc(listing.external_id) + '">Remove from dashboard…</button>' : "")
      + (listing.channel === "biblio"
        ? '<button class="btn item-marketplace-verify" type="button">Compare with BIBLIO export</button>' : "")
      + ((listing.can_sync_woocommerce_stock || listing.can_sync_shopify_stock || listing.can_sync_wix_stock)
        ? '<div class="item-marketplace-tool-group"><strong>Stock</strong>'
          + '<p>Check the store first. Changes affect this linked store listing, not the physical stock record.</p>'
          + '<div class="actions"><button class="btn item-stock-check" data-channel="'
          + esc(listing.channel) + '" type="button">'
          + (listing.verification === "stock_checked" ? "Check stock again" : "Check store stock")
          + '</button>'
          + (listing.verification === "stock_mismatch"
            ? '<button class="btn primary item-stock-update" data-channel="' + esc(listing.channel)
              + '" type="button">Set store stock to ' + Number(item.quantity || 0) + '…</button>'
            : '') + '</div></div>' : '')
      + ((listing.can_check_woocommerce_close || listing.can_check_shopify_close)
        ? '<div class="item-marketplace-tool-group"><strong>After a sale</strong>'
          + '<p>This linked copy has sold out. Check its ' + esc(listing.channel === "shopify" ? "Shopify" : "WooCommerce")
          + ' publication status first. Unpublishing moves '
          + (listing.channel === "shopify"
            ? 'the entire single-variant Shopify product'
            : 'the WooCommerce product')
          + ' to drafts without deleting it.</p>'
          + '<div class="actions"><button class="btn item-close-check" data-channel="'
          + esc(listing.channel) + '" type="button">Check publication status</button>'
          + (listing.close_remote_status === (listing.channel === "shopify" ? "active" : "publish")
              && listing.close_checked_at
              && Number.isFinite(Date.parse(listing.close_checked_at))
              && Date.now() >= Date.parse(listing.close_checked_at)
              && Date.now() - Date.parse(listing.close_checked_at) < 300000
            ? '<button class="btn danger item-close-unpublish" data-channel="' + esc(listing.channel)
              + '" type="button">Unpublish this product…</button>'
            : '') + '</div></div>' : '')
      + itemContentComparisonMarkup(listing, comparison, item.currency)
      + (listing.can_sync_woocommerce_price || listing.can_sync_shopify_price || listing.can_sync_wix_price
        ? '<details class="item-price-tools"><summary>Edit ' + priceType.toLowerCase()
          + ' · ' + esc(money(item.default_price_cents, item.currency)) + '</summary>'
          + '<p>Check the store price first. Promotions and regional prices are not changed.'
          + (listing.channel === "wix"
              ? ' Wix supports one default variant without options or modifiers.'
              : '') + '</p>'
          + '<div class="actions"><button class="btn item-price-check" type="button" data-channel="'
          + esc(listing.channel) + '">'
          + (listing.price_verification === "not_checked" ? "Check store price" : "Check price again")
          + '</button>'
          + (listing.price_verification === "price_mismatch"
              && listing.price_verified_at
              && Number.isFinite(Date.parse(listing.price_verified_at))
              && Date.now() - Date.parse(listing.price_verified_at) < 300000
              && Date.now() >= Date.parse(listing.price_verified_at)
            ? '<button class="btn primary item-price-update" type="button" data-channel="'
              + esc(listing.channel) + '">Set store price to '
              + esc(money(item.default_price_cents, item.currency)) + '…</button>'
            : '')
          + '</div></details>' : '');
    const facts = store
      ? '<div class="item-marketplace-facts">'
        + '<div class="item-marketplace-fact"><span>Stock · ' + esc(stockText) + '</span>'
        + '<strong>Dashboard ' + Number(item.quantity ?? 0) + ' · Store '
        + (Number.isInteger(listing.remote_stock_quantity) ? Number(listing.remote_stock_quantity)
          : listing.verification === "stock_checked" ? Number(item.quantity ?? 0) : "not checked")
        + '</strong></div>'
        + '<div class="item-marketplace-fact"><span>' + priceType + ' · ' + esc(priceText) + '</span>'
        + '<strong>Dashboard ' + esc(money(item.default_price_cents, item.currency))
        + ' · Store ' + (Number.isInteger(listing.remote_price_cents)
          ? esc(money(listing.remote_price_cents, item.currency)) : "not checked")
        + '</strong></div></div>'
      : '<p class="item-marketplace-evidence">' + esc(itemMarketplaceStatusLabel(listing)) + '</p>'
        + (listing.channel === "biblio" ? '<p class="item-marketplace-evidence">Photos saved locally: '
          + Number(listing.photo_count || 0) + ' · Last transfer: '
          + esc(listing.photo_state || "not recorded") + '</p>' : '');
    return '<article class="item-marketplace-row" data-marketplace="' + esc(listing.channel) + '">'
      + '<div class="item-marketplace-main">'
      + '<div class="item-marketplace-head"><strong>' + esc(listing.channel.toUpperCase())
      + '</strong><span class="item-marketplace-state '
      + (attention ? 'attention' : verified ? 'verified' : '') + '">'
      + statusText + '</span></div>'
      + facts
      + (errors.length ? '<div class="item-marketplace-errors">'
        + errors.map(error => '<p class="error">' + esc(error) + '</p>').join("") + '</div>' : '')
      + '<p class="item-marketplace-secondary">Last recorded activity: '
      + esc(itemMarketplaceOperationText(listing.last_operation))
      + (listing.verified_at ? ' · Checked ' + esc(when(listing.verified_at)) : '') + '</p>'
      + '<div class="item-marketplace-utility">'
      + (listing.url ? '<a href="' + esc(listing.url)
          + '" target="_blank" rel="noopener noreferrer">View listing on marketplace ↗</a>' : '')
      + '<details class="item-marketplace-metadata"><summary>Listing ID &amp; details</summary>'
      + '<p>Reference: ' + esc(listing.external_id) + '</p>'
      + '<p>Listing status: ' + esc(listing.status) + '</p>'
      + '<p>Last recorded quantity: ' + Number(listing.quantity ?? 0) + '</p>'
      + '</details></div></div>'
      + '<details class="item-marketplace-manage"' + (state.itemMarketplaceOpenChannel === listing.channel ? ' open' : '') + '><summary>'
      + (attention ? 'Review this listing' : 'Manage this listing')
      + '</summary><div class="item-marketplace-actions">'
      + (actions || '<p>There are no automated edits for this marketplace. Use its website to make changes.</p>')
      + '</div></details></article>';
  });
  const operationsMarkup = operations.map(op => {
    const title = {
      publish:"Publish",update:op.target?.endsWith(":price") ? "Price update"
        : op.target?.endsWith(":content") ? "Listing details update" : "Stock update",photos:"Send photos",
      close:"Close after sale",sync:"Synchronize",verify:"Verify",
    }[op.type] || op.type;
    return '<div class="item-marketplace-history-row"><div><strong>' + esc(op.channel.toUpperCase())
      + ' · ' + esc(title) + '</strong><span>' + esc(itemMarketplaceOperationText(op))
      + (op.error ? ' · ' + esc(op.error) : '') + '</span></div>'
      + (op.next_step
        ? '<span class="marketplace-next-step">' + esc(op.next_step.detail) + '</span>'
        : '')
      + (op.can_inspect_remote && op.next_step?.kind === "inspect_remote"
        ? '<button class="btn item-marketplace-inspect" data-id="' + esc(op.id)
          + '" type="button">Check live result (read only)</button>'
        : '')
      + (op.next_step && ["biblio_photos","biblio_compare","inspect_item"].includes(op.next_step.kind)
        ? '<button class="btn item-marketplace-recovery" data-kind="' + esc(op.next_step.kind)
          + '" type="button">' + esc(op.next_step.label) + '</button>'
        : '')
      + (op.can_retry && op.next_step?.kind === "retry_import"
        ? '<button class="btn item-marketplace-retry" data-id="' + esc(op.id)
          + '" type="button">Retry read-only import…</button>'
        : '') + '</div>';
  }).join("");
  const contentRoot = $("#item-marketplaces-content");
  const expandedDetails = new Set();
  (contentRoot.querySelectorAll?.("details[open]") || []).forEach(detail => {
    const channel = detail.closest(".item-marketplace-row")?.dataset.marketplace || "summary";
    const kind = detail.className || "details";
    expandedDetails.add(channel + ":" + kind);
  });
  contentRoot.innerHTML =
    '<div class="item-marketplace-summary"><div class="item-marketplace-summary-copy">'
    + '<strong>' + Number(item.quantity ?? 0) + '</strong><span>physical units in stock</span>'
    + '<span>' + listings.length + ' linked marketplaces</span>'
    + (reviewCount ? '<span class="item-marketplace-review-count">' + reviewCount
      + ' need review</span>' : '<span>No issues recorded · unverified listings may remain</span>')
    + '</div>'
    + '<div class="actions"><button class="btn primary item-marketplace-publish" type="button">Publish to another marketplace</button>'
    + '<button class="btn item-marketplace-edit" type="button">Edit this item</button>'
    + '</div></div>'
    + (rows.length ? '<div class="item-marketplace-list">' + rows.join("") + '</div>'
      : '<p class="muted">No marketplace listings are linked to this item yet. Use Publish to review available channels.</p>')
    + (closing.length ? '<div class="item-marketplace-closure"><strong>Sold-out follow-up</strong>'
      + closing.map(action => '<p>' + esc(action.channel.toUpperCase())
        + ' · ' + (action.needs_reopen ? 'Stock restored: check whether the listing needs reopening'
          : action.status === "attention" ? "Needs manual review"
          : action.status === "error" ? "Close was not verified"
          : action.status === "running" ? "Closing"
          : "Waiting to close") + '</p>').join("") + '</div>' : '')
    + '<details class="item-marketplace-history"><summary>Recent operations (' + operations.length + ')</summary>'
    + '<p>Transfers may need marketplace confirmation.</p>'
    + (operationsMarkup || '<p>No operations recorded for this item yet.</p>') + '</details>'
    + '<p class="item-marketplace-footnote">Stock and price changes are separate, explicit actions. '
    + 'WooCommerce regular prices, Shopify base prices and Wix actual prices change only when explicitly confirmed.</p>';
  (contentRoot.querySelectorAll?.("details") || []).forEach(detail => {
    const channel = detail.closest(".item-marketplace-row")?.dataset.marketplace || "summary";
    if (expandedDetails.has(channel + ":" + (detail.className || "details"))) {
      detail.open = true;
    }
  });
  const itemId = item.id;
  $(".item-marketplace-publish").onclick = () => openCrossList(itemId);
  $(".item-marketplace-edit").onclick = () => {
    const original = state.inventoryItems.find(row => row.id === itemId);
    if (original) openItemForm(original);
  };
  $$(".item-biblio-remove-local").forEach(button => {
    button.onclick = async () => {
      const bookId = button.dataset.book;
      if (!window.confirm("Remove BIBLIO " + bookId + " from this dashboard? "
        + "This does NOT delete the listing on BIBLIO. It hides the dashboard record "
        + "until you add it again from Inventory. Finish any pending transfers first.")) return;
      button.disabled = true;
      try {
        await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/biblio/remove-local", {
          method:"POST",body:JSON.stringify({book_id:bookId}),
        });
        flash("BIBLIO dashboard posting removed. The BIBLIO seller listing is unchanged. "
          + "Use Publish to BIBLIO in Inventory to re-add this posting.");
        state.biblioBookChoices = null;
        await inventory();
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash("Could not remove dashboard posting: " + error.message,true);
        button.disabled = false;
      }
    };
  });
  $$(".item-marketplace-photos").forEach(button => {
    button.onclick = async () => {
      state.biblioPhotoTarget = button.dataset.book;
      state.biblioPhotoExpanded = true;
      await selectView("connector-biblio");
      const target = $(".biblio-photos-panel");
      if (target) {
        target.open = true;
        target.scrollIntoView({behavior:"smooth",block:"center"});
        const field = $("#biblio-photo-book-id");
        if (field) field.value = button.dataset.book;
        await inspectBiblioPhotoTarget();
      }
    };
  });
  $$(".item-marketplace-verify").forEach(button => {
    button.onclick = async () => {
      await selectView("connector-biblio");
      const target = $("#biblio-compare-panel");
      if (target) {
        target.open = true;
        target.scrollIntoView({behavior:"smooth",block:"center"});
      }
    };
  });
  $$(".item-close-check").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset?.channel === "shopify" ? "shopify" : "woocommerce";
      const label = channel === "shopify" ? "Shopify" : "WooCommerce";
      state.itemMarketplaceOpenChannel = channel;
      button.disabled = true;
      try {
        const result = await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/" + channel + "/check-close", {method:"POST"});
        flash(result.verified_closed
          ? label + " confirms this product is already a draft."
          : result.can_unpublish
            ? label + " confirms this product is active. You can now unpublish it."
            : label + " status is " + result.status + ". Review the product on " + label + ".");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash("Could not verify " + label + " publication status: " + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".item-close-unpublish").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset?.channel === "shopify" ? "shopify" : "woocommerce";
      const label = channel === "shopify" ? "Shopify" : "WooCommerce";
      if (!window.confirm("Unpublish the linked " + label + " product for this sold-out item? "
        + (channel === "shopify"
          ? "Shopify changes publication for the whole product, which must have exactly one variant. "
          : "")
        + "It will become a draft and disappear from the public store. "
        + "This does not delete it or change physical stock. Restoring it requires "
        + "checking and republishing the product on " + label + ".")) return;
      state.itemMarketplaceOpenChannel = channel;
      button.disabled = true;
      try {
        await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/" + channel + "/close", {method:"POST"});
        flash(label + " confirmed that this product is now a draft.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash(label + " closure not verified. Check publication status before retrying. "
          + error.message, true);
        button.disabled = false;
      }
    };
  });
  // One workflow for every supported store. Read-only check comes first.
  $$(".item-stock-check").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset.channel;
      const marketplace = {woocommerce:"WooCommerce", shopify:"Shopify", wix:"Wix"}[channel];
      if (!marketplace) return;
      button.disabled = true;
      try {
        const result = await api(
          "/api/app/inventory/" + encodeURIComponent(itemId)
            + "/marketplaces/" + channel + "/check-stock",
          {method:"POST"},
        );
        flash(result.matches
          ? marketplace + ": stock matches the dashboard (" + result.local_quantity + ")."
          : marketplace + ": " + result.remote_quantity + " listed, "
            + result.local_quantity + " in the dashboard. Check the difference before updating.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash("Could not check " + marketplace + " stock: " + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".item-stock-update").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset.channel;
      const marketplace = {woocommerce:"WooCommerce", shopify:"Shopify", wix:"Wix"}[channel];
      if (!marketplace) return;
      const desired = Number(item.quantity || 0);
      if (!window.confirm(
        "Set " + marketplace + " stock to " + desired + " unit(s)? "
        + "This changes the marketplace only. The dashboard checks the remote identity "
        + "and current stock first, then checks the result. If anything differs, "
        + "the update stops for manual review."
      )) return;
      button.disabled = true;
      try {
        const result = await api(
          "/api/app/inventory/" + encodeURIComponent(itemId)
            + "/marketplaces/" + channel + "/stock",
          {method:"POST"},
        );
        flash(result.remote_verified
          ? marketplace + ": stock verified (" + result.quantity + ")."
          : marketplace + ": remote result needs checking.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash(marketplace + " stock is not verified. Check it before another update. "
          + error.message, true);
        button.disabled = false;
      }
    };
  });

  $$(".item-price-check").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset.channel;
      const store = {woocommerce:"WooCommerce regular price",shopify:"Shopify base price",wix:"Wix actual price"}[channel];
      if (!store) return;
      button.disabled = true;
      try {
        const result = await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/" + channel + "/check-price", {method:"POST"});
        flash(result.matches ? store + " matches the dashboard."
          : store + " differs from the default asking price.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash(store + " check: " + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".item-price-update").forEach(button => {
    button.onclick = async () => {
      const channel = button.dataset.channel;
      const store = {woocommerce:"WooCommerce regular price",shopify:"Shopify base price",wix:"Wix actual price"}[channel];
      if (!store) return;
      const price = money(item.default_price_cents, item.currency);
      if (!window.confirm("Set the " + store + " to " + price + "? "
        + "Only this linked product or variant price is changed. "
        + "Stock, promotions and regional prices will not be modified.")) return;
      button.disabled = true;
      try {
        const result = await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/" + channel + "/price", {method:"POST"});
        flash(result.remote_verified ? store + " verified at " + price + "."
          : "Price update needs remote verification.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash(store + " not confirmed. Check the store before retrying. "
          + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".item-content-check").forEach(button => {
    button.onclick = async () => {
      button.disabled = true;
      state.itemMarketplaceOpenChannel = button.dataset.channel;
      try {
        await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/woocommerce/check-content", {method:"POST"});
        flash("WooCommerce details checked. Review individual differences below.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash("Could not check WooCommerce details: " + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".item-content-tools").forEach(panel => {
    const boxes = Array.from(panel.querySelectorAll(".item-content-select"));
    const submit = panel.querySelector(".item-content-update");
    if (!submit) return;
    const update = () => {
      const count = boxes.filter(box => box.checked).length;
      submit.disabled = count === 0;
      submit.textContent = count ? "Update " + count + " selected field(s)…" : "Update selected fields…";
    };
    boxes.forEach(box => { box.onchange = update; });
    submit.onclick = async () => {
      const fields = boxes.filter(box => box.checked).map(box => box.value);
      if (!fields.length) return;
      if (!window.confirm("Update only " + fields.join(" and ")
        + " on this linked WooCommerce listing? Stock, price, ISBN, images and publication status will not change. "
        + "Unselected fields will be left unchanged.")) return;
      submit.disabled = true;
      state.itemMarketplaceOpenChannel = "woocommerce";
      try {
        await api("/api/app/inventory/" + encodeURIComponent(itemId)
          + "/marketplaces/woocommerce/content",
          {method:"POST", body:JSON.stringify({fields})});
        flash("WooCommerce confirmed the selected content changes.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash("Content update not verified. Check WooCommerce before retrying: "
          + error.message, true);
        submit.disabled = false;
      }
    };
  });
  $$(".item-marketplace-inspect").forEach(button => {
    button.onclick = () => inspectUncertainMarketplaceOperation(button.dataset.id, button, itemId);
  });
  $$(".item-marketplace-recovery").forEach(button => {
    button.onclick = async () => {
      if (button.dataset.kind === "inspect_item") {
        return openItemMarketplaces(itemId);
      }
      await selectView("connector-biblio");
      await openMarketplaceRecovery(button.dataset.kind, itemId);
    };
  });
  $$(".item-marketplace-retry").forEach(button => {
    button.onclick = async () => {
      if (!window.confirm("Retry this read-only import? It does not publish listings, "
        + "change stock or resend photographs.")) return;
      button.disabled = true;
      try {
        await api("/api/app/marketplace-operations/" + encodeURIComponent(button.dataset.id) + "/retry",
          {method:"POST"});
        flash("Safe operation queued. It will appear in this item's history.");
        await openItemMarketplaces(itemId);
      } catch (error) {
        flash(error.message, true);
        button.disabled = false;
      }
    };
  });
}

async function openItemMarketplaces(itemId) {
  if (state.itemMarketplaceId !== itemId) state.itemMarketplaceOpenChannel = null;
  state.itemMarketplaceId = itemId;
  const panel = $("#item-marketplaces-panel");
  panel.classList.remove("hidden");
  $("#item-marketplaces-content").textContent = "Loading linked listings and operation history…";
  panel.scrollIntoView({behavior:"smooth",block:"start"});
  try {
    const base = "/api/app/inventory/" + encodeURIComponent(itemId);
    const [data, comparison] = await Promise.all([
      api(base + "/marketplace-status"),
      api(base + "/content-comparison"),
    ]);
    if (state.itemMarketplaceId === itemId) renderItemMarketplacePanel({
      ...data, content_comparison: comparison,
    });
  } catch (error) {
    $("#item-marketplaces-content").textContent = "Could not load marketplace status: " + error.message;
  }
}

$("#close-item-marketplaces").onclick = () => {
  state.itemMarketplaceId = null;
  state.itemMarketplaceOpenChannel = null;
  $("#item-marketplaces-panel").classList.add("hidden");
};

function inventoryCrossListAction(item) {
  if (!item?.id) return "";
  return '<button class="btn item-marketplaces" data-item-id="' + esc(item.id)
    + '" type="button">Marketplaces</button>'
    + '<button class="btn cross-list" data-item-id="' + esc(item.id)
    + '" type="button">Publish</button>';
}

function listingCrossListAction(row) {
  if (row.channel !== "vinted") return "";
  if (!row.inventory_item_id) {
    return '<button class="btn cross-list-link" data-listing-id="' + esc(row.id)
      + '">Link to inventory</button>';
  }
  return '<button class="btn cross-list" data-item-id="' + esc(row.inventory_item_id)
    + '" data-source-listing-id="' + esc(row.id) + '">Cross-list</button>';
}

function crossListStatusLabel(status) {
  return {
    ready: "Ready",
    manual: "Manual",
    listed: "Already listed",
    connect: "Needs connection",
    needs_fields: "Needs fields",
    review: "Needs review",
    not_writable: "Not writable yet",
  }[status] || status || "Unavailable";
}

function crossListGroup(destination) {
  if (destination.status === "ready") return "ready";
  if (destination.status === "manual") return "manual";
  if (destination.status === "listed") return "listed";
  if (["connect", "needs_fields", "review"].includes(destination.status)) return "attention";
  return "unavailable";
}

function crossListGroupLabel(group) {
  return {
    ready: "Ready to publish",
    manual: "Prepare manually",
    attention: "Needs setup or review",
    listed: "Already listed",
    unavailable: "Not writable yet",
  }[group] || group;
}

function crossListDestinationAction(destination) {
  if (destination.action === "vestiaire") return '<button class="btn primary cross-destination-vestiaire" type="button">Prepare / manage</button>';
  if (destination.action === "publish") {
    return '<button class="btn primary cross-destination-publish" data-channel="' + esc(destination.channel) + '">Publish</button>';
  }
  if (destination.action === "biblio") {
    return '<button class="btn primary cross-destination-biblio">Review / publish</button>';
  }
  if (destination.action === "biblio_classify") {
    return '<button class="btn primary cross-destination-biblio-classify">Mark as book & review</button>';
  }
  if (destination.action === "connect") {
    return '<button class="btn cross-destination-connect" data-channel="' + esc(destination.channel) + '">Connect</button>';
  }
  if (destination.action === "edit" || destination.action === "review") {
    return '<button class="btn cross-destination-review" data-channel="' + esc(destination.channel) + '">Review fields</button>';
  }
  if (destination.action === "open" && destination.url) {
    return '<a class="btn" href="' + esc(destination.url) + '" target="_blank" rel="noreferrer">Open listing</a>';
  }
  return "";
}

function renderCrossList(data) {
  if (!state.crossList) return;
  state.crossList.data = data;
  const fields = data.fields || {};
  const source = data.source || {};
  $("#cross-list-title").textContent = "Cross-list " + (data.item_title || "item");
  $("#cross-list-source").innerHTML = source.channel === "vinted"
    ? 'Using <strong>Vinted</strong> as the listing source'
      + (source.url ? ' · <a href="' + esc(source.url) + '" target="_blank" rel="noreferrer">open source</a>' : "")
    : "Using master inventory data; no linked Vinted source was selected.";
  const prefilled = [
    ["ISBN", fields.isbn],
    ["Barcode", fields.isbn ? null : fields.barcode],
    ["Author", fields.author],
    ["Publisher", fields.publisher],
    ["Edition", fields.edition],
    ["Published", fields.publish_date || fields.publication_year],
    ["Language", fields.language],
    ["Binding", fields.binding],
    ["Pages", fields.pages],
    ["Condition", fields.condition],
    ["Brand", fields.brand],
    ["Size", fields.size],
    ["Colour", fields.colour],
    ["Material", fields.material],
  ].filter(([, value]) => value != null && String(value).trim() !== "");
  $("#cross-list-summary").innerHTML = [
    "<span><strong>Title:</strong> " + esc(fields.title || "Missing") + "</span>",
    "<span><strong>Price:</strong> " + esc(fields.price_cents == null ? "Missing" : money(fields.price_cents, fields.currency)) + "</span>",
    "<span><strong>Stock:</strong> " + esc(fields.quantity == null ? "—" : fields.quantity) + "</span>",
    "<span><strong>Photos:</strong> " + esc(source.photo_count || 0) + "</span>",
    ...(prefilled.length
      ? ['<span class="cross-list-prefilled"><strong>Prefilled:</strong> '
        + prefilled.map(([label, value]) => esc(label) + " " + esc(value)).join(" · ")
        + "</span>"]
      : []),
    ...(data.enrichment_warning
      ? ['<span class="cross-list-warning"><strong>ISBN lookup:</strong> ' + esc(data.enrichment_warning) + "</span>"]
      : []),
  ].join("");

  const destinations = (Array.isArray(data.destinations) ? data.destinations : [])
    .filter(destination => destination.channel !== "biblio");
  const groupOrder = ["ready", "manual", "attention", "listed", "unavailable"];
  const groups = groupOrder.map((group) => ({
    group,
    rows: destinations.filter((destination) => crossListGroup(destination) === group),
  })).filter((entry) => entry.rows.length);

  $("#cross-list-destinations").innerHTML = groups.length
    ? groups.map(({ group, rows }) =>
      '<section class="cross-list-group" data-group="' + esc(group) + '">'
      + '<div class="cross-list-group-head"><strong>' + esc(crossListGroupLabel(group)) + '</strong>'
      + '<span>' + rows.length + '</span></div>'
      + rows.map((destination) =>
        '<div class="cross-list-destination ' + esc(destination.status) + '">'
        + '<div class="cross-list-destination-name"><span>' + esc(destination.display_name) + '</span>'
        + '<span class="cross-list-state">' + esc(crossListStatusLabel(destination.status)) + "</span></div>"
        + '<div class="cross-list-destination-copy">' + esc(destination.reason || "") + "</div>"
        + '<div class="actions">' + crossListDestinationAction(destination) + "</div></div>"
      ).join("")
      + "</section>"
    ).join("")
    : '<div class="empty">No cross-list destinations are available.</div>';

  document.querySelectorAll(".cross-destination-vestiaire").forEach(button => { button.onclick = openVestiaireReview; });
  document.querySelectorAll(".cross-destination-publish").forEach((button) => {
    button.onclick = () => publishCrossDestination(button.dataset.channel, button);
  });
  document.querySelectorAll(".cross-destination-connect").forEach((button) => {
    button.onclick = () => openCrossListConnection(button.dataset.channel);
  });
  document.querySelectorAll(".cross-destination-biblio").forEach((button) => {
    button.onclick = async () => {
      const current = state.crossList;
      if (!current?.itemId) return;
      $("#cross-list-panel").classList.add("hidden");
      await openBiblioPublish(current.itemId, current.sourceListingId);
    };
  });
  document.querySelectorAll(".cross-destination-biblio-classify").forEach((button) => {
    button.onclick = async () => {
      const current = state.crossList;
      if (!current?.itemId) return;
      button.disabled = true;
      button.textContent = "Updating…";
      try {
        await api("/api/app/inventory/" + encodeURIComponent(current.itemId), {
          method: "PATCH",
          body: JSON.stringify({ category: "book" }),
        });
        const itemId = current.itemId;
        const sourceListingId = current.sourceListingId || null;
        await inventory();
        $("#cross-list-panel").classList.add("hidden");
        flash("Marked as Book. Review the BIBLIO fields below.");
        await openBiblioPublish(itemId, sourceListingId);
      } catch (error) {
        flash(error.message, true);
        button.disabled = false;
        button.textContent = "Mark as book & review";
      }
    };
  });
  document.querySelectorAll(".cross-destination-review").forEach((button) => {
    button.onclick = () => openCrossListReview(button.dataset.channel);
  });
}

async function openCrossList(itemId, sourceListingId = null) {
  if (!itemId) return flash("Link this listing to a physical inventory item first.", true);
  if (state.view !== "inventory") await selectView("inventory");
  state.crossList = { itemId, sourceListingId, data: null, reviewChannel: null };
  $("#cross-list-panel").classList.remove("hidden");
  $("#cross-list-review").classList.add("hidden");
  $("#vestiaire-review")?.classList.add("hidden");
  $("#cross-list-title").textContent = "Checking destinations…";
  $("#cross-list-source").textContent = "";
  $("#cross-list-summary").innerHTML = "";
  $("#cross-list-destinations").innerHTML = '<div class="empty">Checking connected platforms and listing requirements…</div>';
  $("#cross-list-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const suffix = sourceListingId ? "?source_listing_id=" + encodeURIComponent(sourceListingId) : "";
    const data = await api("/api/app/inventory/" + encodeURIComponent(itemId) + "/cross-list" + suffix);
    renderCrossList(data);
  } catch (error) {
    $("#cross-list-destinations").innerHTML = '<div class="empty">' + esc(error.message) + "</div>";
    flash(error.message, true);
  }
}

async function publishCrossDestination(channel, button, overrides = null) {
  const current = state.crossList;
  if (!current?.itemId || !channel) return;
  button.disabled = true;
  const old = button.textContent;
  button.textContent = "Publishing…";
  try {
    const payload = {
      source_listing_id: current.sourceListingId || null,
      ...(overrides || {}),
    };
    const result = await api(
      "/api/app/inventory/" + encodeURIComponent(current.itemId) + "/cross-list/" + encodeURIComponent(channel),
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
    flash("Published to " + (connectorSchemas[channel]?.title || channel) + ".");
    $("#cross-list-review").classList.add("hidden");
    await inventory();
    await openCrossList(current.itemId, current.sourceListingId);
  } catch (error) {
    flash(error.message, true);
    button.disabled = false;
    button.textContent = old;
  }
}

const VESTIAIRE_FIELDS = ["title","description","brand","category","subcategory","condition","size","colour","material","measurements"];
function vestiaireDestination() {
  return state.crossList?.data?.destinations?.find(row => row.channel === "vestiaire");
}
function openVestiaireReview() {
  const manual = vestiaireDestination()?.manual;
  if (!manual) return;
  $("#cross-list-review").classList.add("hidden");
  const draft = manual.draft || {};
  const listing = manual.listing;
  $("#vestiaire-state").textContent = "Status: " + (draft.status || "draft") + " · " + (manual.stock ?? 0) + " in stock · manually tracked";
  $("#vestiaire-hints").textContent = "Source category: " + (draft.source_category || "unknown") + " · Source condition: " + (draft.source_condition || "unknown") + " · Currency: " + (draft.currency || "EUR");
  for (const [field, values] of [["category", manual.categories],["condition", manual.conditions]]) {
    $("#vestiaire-" + field).innerHTML = '<option value="">Select after review</option>' + (values || []).map(value => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join("");
  }
  VESTIAIRE_FIELDS.forEach(field => { $("#vestiaire-" + field).value = draft[field] || ""; });
  $("#vestiaire-price").value = draft.price_cents == null ? "" : (draft.price_cents / 100).toFixed(2);
  $("#vestiaire-external").value = listing?.external_id || "";
  $("#vestiaire-url").value = listing?.url || "";
  $("#vestiaire-order").value = "";
  $("#vestiaire-sale").value = "";
  const photos = (draft.image_urls || []).filter(url => /^https:\/\/images\d*\.vinted\.(net|com)\//i.test(url));
  $("#vestiaire-photos").innerHTML = photos.map(url => '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(url) + '" alt="Source photo">').join("")
    + '<p class="muted">' + photos.length + ' downloadable source photos. Supply your own original photos for any missing images.</p>';
  const live = listing?.status === "active";
  const sold = listing?.status === "sold";
  $("#vestiaire-save").disabled = live || sold || !manual.stock;
  $("#vestiaire-submitted").disabled = live || sold || !manual.stock;
  $("#vestiaire-active").disabled = sold || !manual.stock;
  $("#vestiaire-ended").disabled = !live && draft.status !== "submitted";
  $("#vestiaire-sold").disabled = !live && !sold;
  $("#vestiaire-cancelled").disabled = !sold;
  $("#vestiaire-review").classList.remove("hidden");
  $("#vestiaire-review").scrollIntoView({behavior:"smooth",block:"nearest"});
}
function vestiaireForm(action) {
  const payload = {action,source_listing_id:state.crossList?.sourceListingId || null};
  VESTIAIRE_FIELDS.forEach(field => {payload[field] = $("#vestiaire-" + field).value.trim();});
  for (const [id,key] of [["price","price_cents"],["sale","sale_cents"]]) {
    const value = $("#vestiaire-" + id).value;
    if (value !== "") {
      if (!Number.isFinite(Number(value)) || Number(value) <= 0) throw new Error("Enter a positive price.");
      payload[key] = Math.round(Number(value) * 100);
    }
  }
  payload.external_id = $("#vestiaire-external").value.trim();
  payload.url = $("#vestiaire-url").value.trim();
  payload.order_reference = $("#vestiaire-order").value.trim();
  return payload;
}
async function saveVestiaire(action, button, {reopen=true} = {}) {
  const current = state.crossList;
  if (!current?.itemId) return;
  const payload = vestiaireForm(action);
  const old = button.textContent;
  button.disabled = true; button.textContent = "Saving…";
  try {
    const result = await api("/api/app/inventory/" + encodeURIComponent(current.itemId) + "/vestiaire", {method:"POST",body:JSON.stringify(payload)});
    if (state.crossList !== current) return;
    const dest = vestiaireDestination();
    if (dest) {
      dest.manual = result;
      dest.status = result.listing?.status === "active" ? "listed" : "manual";
    }
    renderCrossList(current.data);
    flash("Vestiaire record saved locally.");
    if (["active","ended","sold","cancelled"].includes(action)) await inventory();
    if (reopen && state.crossList === current) openVestiaireReview();
    return result;
  } finally {button.textContent = old; if (!reopen || state.crossList !== current) button.disabled = false;}
}
function bindVestiaireReview() {
  if (!$("#vestiaire-review")) return;
  const confirmations = {
    submitted:"Confirm you submitted this listing in the Vestiaire seller app.",
    active:"Confirm this exact listing is live on Vestiaire.",
    ended:"Confirm you have removed this listing on Vestiaire.",
    sold:"Record this actual sale and trigger shared-stock reconciliation?",
    cancelled:"Confirm the original Vestiaire sale was cancelled. No remote listing will be reopened."
  };
  $("#vestiaire-close").onclick = () => $("#vestiaire-review").classList.add("hidden");
  for (const action of ["draft","submitted","active","ended","sold","cancelled"]) {
    const button = $("#vestiaire-" + (action === "draft" ? "save" : action));
    button.onclick = async () => {
      if (confirmations[action] && !window.confirm(confirmations[action])) return;
      try {await saveVestiaire(action, button);} catch (error) {button.disabled=false; flash(error.message,true);}
    };
  }
  $("#vestiaire-copy").onclick = async () => {
    try {
      const data = vestiaireForm("draft");
      const content = VESTIAIRE_FIELDS.map(field => field.charAt(0).toUpperCase()+field.slice(1)+": "+data[field]).join("\n")
        + "\nPrice: " + (data.price_cents == null ? "Not set" : (data.price_cents/100).toFixed(2)) + " " + (vestiaireDestination()?.manual?.draft?.currency || "EUR");
      await copyTextCompat(content); flash("Listing text copied.");
    } catch (error) {flash(error.message,true);}
  };
  $("#vestiaire-export").onclick = async () => {
    const button = $("#vestiaire-export"), current = state.crossList;
    if (!current?.itemId) return;
    button.disabled = true;
    try {
      const manual = vestiaireDestination()?.manual;
      if (!manual?.listing || !["active","sold"].includes(manual.listing.status)) {
        await saveVestiaire(manual?.draft?.status === "submitted" ? "submitted" : "draft", button, {reopen:false});
      }
      button.disabled = true;
      const result = await fetch("/api/app/inventory/" + encodeURIComponent(current.itemId) + "/vestiaire/photos.zip", {credentials:"same-origin"});
      if (!result.ok) throw new Error("Photo export failed (HTTP " + result.status + ")");
      const blob = await result.blob();
      downloadFavouriteBlob(blob,"vestiaire-listing.zip");
      flash((result.headers.get("X-Photos-Available") || "0") + "/" + (result.headers.get("X-Photos-Total") || "0") + " source photos exported. Review missing photos in the ZIP.");
    } catch (error) {flash(error.message,true);}
    finally {button.disabled = false;}
  };
}
bindVestiaireReview();

function openCrossListReview(channel) {
  $("#vestiaire-review")?.classList.add("hidden");
  const current = state.crossList;
  const data = current?.data;
  const fields = data?.fields || {};
  if (!current?.itemId || !channel) return;
  current.reviewChannel = channel;
  $("#cross-list-review-title").textContent = "Review for " + (connectorSchemas[channel]?.title || channel);
  $("#cross-list-review-name").value = fields.title || "";
  $("#cross-list-review-description").value = fields.description || "";
  $("#cross-list-review-price").value = fields.price_cents == null ? "" : (Number(fields.price_cents) / 100).toFixed(2);
  $("#cross-list-review-stock").value = fields.quantity == null ? "0" : String(fields.quantity);
  const destination = (data.destinations || []).find((row) => row.channel === channel);
  $("#cross-list-review-warning").textContent = destination?.reason || "";
  $("#cross-list-review-publish").textContent = "Publish to " + (connectorSchemas[channel]?.title || channel);
  $("#cross-list-review").classList.remove("hidden");
  $("#cross-list-review").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function publishReviewedCrossList() {
  const current = state.crossList;
  const channel = current?.reviewChannel;
  if (!current?.itemId || !channel) return;
  const title = $("#cross-list-review-name").value.trim();
  const description = $("#cross-list-review-description").value.trim();
  const priceValue = Number($("#cross-list-review-price").value);
  const quantityValue = Number($("#cross-list-review-stock").value);
  if (!title) return flash("Title is required.", true);
  if (!Number.isFinite(priceValue) || priceValue <= 0) return flash("Price must be greater than zero.", true);
  if (!Number.isInteger(quantityValue) || quantityValue < 0) return flash("Stock must be a non-negative whole number.", true);

  const originalQuantity = Number(current.data?.fields?.quantity ?? 0);
  const button = $("#cross-list-review-publish");
  if (quantityValue !== originalQuantity) {
    try {
      button.disabled = true;
      button.textContent = "Updating stock…";
      await api("/api/app/inventory/" + encodeURIComponent(current.itemId), {
        method: "PATCH",
        body: JSON.stringify({ quantity: quantityValue }),
      });
      current.data.fields.quantity = quantityValue;
      button.disabled = false;
      button.textContent = "Publish to " + (connectorSchemas[channel]?.title || channel);
    } catch (error) {
      button.disabled = false;
      button.textContent = "Publish to " + (connectorSchemas[channel]?.title || channel);
      return flash(error.message, true);
    }
  }
  await publishCrossDestination(channel, button, {
    title,
    description,
    price_cents: Math.round(priceValue * 100),
  });
}

async function openCrossListConnection(channel) {
  if (state.crossList) state.crossList.connectChannel = channel;
  await selectView("connector-" + channel);
  const connector = (state.connectors || []).find((row) => row.channel === channel);
  if (!connector || !connectorSchemas[channel]) {
    return flash("This destination has no connection form yet.", true);
  }
  openConnectorConfig(channel, connector);
}

$("#cross-list-review-close").onclick = () => {
  if (state.crossList) state.crossList.reviewChannel = null;
  $("#cross-list-review").classList.add("hidden");
};
$("#cross-list-review-publish").onclick = publishReviewedCrossList;

function bindCrossListButtons() {
  document.querySelectorAll(".cross-list").forEach((button) => {
    button.onclick = () => openCrossList(
      button.dataset.itemId,
      button.dataset.sourceListingId || null,
    );
  });
  document.querySelectorAll(".cross-list-link").forEach((button) => {
    button.onclick = () => linkListingToInventory(button.dataset.listingId);
  });
}

function biblioSourceBadge(source) {
  if (!source) return "";
  const labels = {
    vinted: "Vinted",
    isbn: "ISBN lookup",
    master: "Master",
    vinted_barcode: "Vinted barcode",
    master_barcode: "Master barcode",
    review: "Reviewed",
    biblio: "BIBLIO",
    default: "Default",
  };
  return '<span class="biblio-source">' + esc(labels[source] || source) + "</span>";
}

function renderBiblioPublish(data) {
  state.biblioPublish.data = data;
  $("#biblio-publish-title").textContent = (data.action === "update" ? "Update " : "Publish ") + (data.item_title || "book");
  const source = data.source || {};
  $("#biblio-publish-source").innerHTML = source.channel === "vinted"
    ? 'Using the linked <strong>Vinted listing</strong> as the source'
      + (source.url ? ' · <a href="' + esc(source.url) + '" target="_blank" rel="noreferrer">open Vinted</a>' : "")
    : "No linked Vinted source was found; using the master inventory record.";

  const photoUrls = Array.isArray(source.image_urls) ? source.image_urls.filter(Boolean).slice(0, 12) : [];
  const photoPreview = $("#biblio-photo-preview");
  if (photoUrls.length) {
    photoPreview.classList.remove("hidden");
    photoPreview.innerHTML = '<div class="biblio-photo-copy"><strong>'
      + photoUrls.length + ' Vinted photo' + (photoUrls.length === 1 ? "" : "s")
      + ' will be uploaded automatically to BIBLIO.</strong>'
      + '<span>' + (photoUrls.length > 1
        ? 'Multiple photos require BIBLIO to map the BookID.jpg, BookID_1.jpg, BookID_2.jpg… filename convention for your seller account.'
        : 'No manual image upload is required.') + '</span></div>'
      + '<div class="biblio-photo-strip">'
      + photoUrls.map((url, index) =>
        '<img src="' + esc(url) + '" alt="Vinted photo ' + (index + 1) + '" loading="lazy">'
      ).join("")
      + '</div>';
  } else {
    photoPreview.classList.add("hidden");
    photoPreview.innerHTML = "";
  }

  const fields = data.fields || {};
  const sources = data.field_sources || {};
  const enrichment = data.bibliographic_enrichment || {};
  const bibliographicSources = data.bibliographic_sources || {};
  const bookIdValue = fields.book_id || data.book_id_suggestion || "";
  const bookIdEditable = !data.book_id_locked;
  const rows = [
    ["title", "Title", fields.title || "", sources.title, true, true],
    ["author", "Author", fields.author || "", sources.author, true, true],
    ["description", "Description", fields.description || "", sources.description, true, true],
    ["isbn", "ISBN", fields.isbn || "", sources.isbn, true, false],
    ["subtitle", "Subtitle", enrichment.subtitle || "", bibliographicSources.subtitle || null, true, false],
    ["publisher", "Publisher", enrichment.publisher || "", bibliographicSources.publisher || null, true, false],
    ["edition", "Edition", enrichment.edition || "", bibliographicSources.edition || null, true, false],
    ["binding", "Binding", enrichment.binding || "", bibliographicSources.binding || null, true, false],
    ["language", "Language", enrichment.language || "", bibliographicSources.language || null, true, false],
    ["publish_date", "Publish date", enrichment.publish_date || "", bibliographicSources.publish_date || null, true, false],
    ["pages", "Pages", enrichment.pages || "", bibliographicSources.pages || null, true, false],
    ["condition", "Condition", enrichment.condition || "", bibliographicSources.condition || null, true, false],
    ["publication_place", "Publication place", enrichment.publication_place || "", bibliographicSources.publication_place || null, true, false],
    ["first_edition", "First edition", enrichment.first_edition ?? "", bibliographicSources.first_edition || null, true, false],
    ["signed", "Signed", enrichment.signed ?? "", bibliographicSources.signed || null, true, false],
    ["dust_jacket_present", "Dust jacket present", enrichment.dust_jacket_present ?? "", bibliographicSources.dust_jacket_present || null, true, false],
    ["dust_jacket_condition", "Dust jacket condition", enrichment.dust_jacket_condition || "", bibliographicSources.dust_jacket_condition || null, true, false],
    ["dust_jacket_description", "Dust jacket description", enrichment.dust_jacket_description || "", bibliographicSources.dust_jacket_description || null, true, false],
    ["illustrator", "Illustrator", enrichment.illustrator || "", bibliographicSources.illustrator || null, true, false],
    ["keywords", "Keywords", enrichment.keywords || "", bibliographicSources.keywords || null, true, false],
    ["catalog_1", "Catalog 1", enrichment.catalog_1 || "", bibliographicSources.catalog_1 || null, true, false],
    ["catalog_2", "Catalog 2", enrichment.catalog_2 || "", bibliographicSources.catalog_2 || null, true, false],
    ["catalog_3", "Catalog 3", enrichment.catalog_3 || "", bibliographicSources.catalog_3 || null, true, false],
    ["catalog_4", "Catalog 4", enrichment.catalog_4 || "", bibliographicSources.catalog_4 || null, true, false],
    ["catalog_5", "Catalog 5", enrichment.catalog_5 || "", bibliographicSources.catalog_5 || null, true, false],
    ["catalog_6", "Catalog 6", enrichment.catalog_6 || "", bibliographicSources.catalog_6 || null, true, false],
    ["catalog_7", "Catalog 7", enrichment.catalog_7 || "", bibliographicSources.catalog_7 || null, true, false],
    ["catalog_8", "Catalog 8", enrichment.catalog_8 || "", bibliographicSources.catalog_8 || null, true, false],
    ["price_cents", "Price", fields.price_cents == null ? "" : (Number(fields.price_cents) / 100).toFixed(2), sources.price_cents, true, true],
    ["book_id", data.book_id_locked ? "Book ID (locked after first upload)" : "Book ID", bookIdValue, sources.book_id, bookIdEditable, true],
    ["quantity", "Quantity", fields.quantity, sources.quantity, false, true],
    ["photos", "Photos", source.photo_count ? source.photo_count + " Vinted photo" + (source.photo_count === 1 ? "" : "s") + " - automatic BIBLIO upload" : "No Vinted photos available", source.photo_count ? "vinted" : null, false, false],
  ];
  const renderedFields = rows.map(([key, label, value, sourceName, editable, required]) => {
    const missing = required && (value == null || String(value).trim() === "");
    let valueHtml;
    if (editable) {
      const booleanField = ["first_edition", "signed", "dust_jacket_present"].includes(key);
      if (booleanField) {
        const selected = value === true ? "true" : (value === false ? "false" : "");
        valueHtml = '<select class="biblio-review-input" data-field="' + esc(key)
          + '" data-type="boolean" data-required="' + (required ? "true" : "false") + '">'
          + '<option value=""' + (selected === "" ? " selected" : "") + '>Not set</option>'
          + '<option value="true"' + (selected === "true" ? " selected" : "") + '>Yes</option>'
          + '<option value="false"' + (selected === "false" ? " selected" : "") + '>No</option>'
          + '</select>';
      } else if (key === "description" || key === "dust_jacket_description") {
        valueHtml = '<textarea class="biblio-review-input" data-field="' + esc(key) + '" data-required="' + (required ? "true" : "false")
          + '" rows="4" placeholder="' + esc(key === "description" ? "Description required by BIBLIO" : "Dust jacket description (optional)") + '">'
          + esc(value || "") + '</textarea>';
      } else {
        const type = key === "price_cents" || key === "pages" ? "number" : "text";
        const extra = key === "price_cents"
          ? ' min="0" step="0.01" inputmode="decimal"'
          : (key === "pages" ? ' min="0" step="1" inputmode="numeric"' : "");
        const placeholder = key === "book_id" ? "Unique BIBLIO Book ID" : (required ? label : label + " (optional)");
        valueHtml = '<input class="biblio-review-input" data-field="' + esc(key) + '" data-required="' + (required ? "true" : "false")
          + '" type="' + type + '"' + extra + ' value="' + esc(value || "") + '" placeholder="' + esc(placeholder) + '">';
      }
    } else {
      valueHtml = '<strong>' + esc(value == null || value === "" ? "—" : value) + '</strong>';
    }
    return '<div class="biblio-field ' + (missing ? "missing" : "") + '">'
      + '<span class="biblio-field-label">' + esc(label) + '</span>'
      + valueHtml
      + (sourceName ? biblioSourceBadge(sourceName) : "")
      + '</div>';
  });
  // Put core listing fields up front. The extended BIBLIO catalogue format has
  // many useful but optional fields; rendering all of them at once obscures
  // the actual publication decision.
  const essentials = new Set(["title","author","description","isbn","condition",
    "price_cents","book_id","quantity","photos"]);
  const standardRows = renderedFields.filter((_, index) => essentials.has(rows[index][0]));
  const extraRows = renderedFields.filter((_, index) => !essentials.has(rows[index][0]));
  $("#biblio-publish-fields").innerHTML =
    '<div class="biblio-review-main"><h3>Check this listing</h3>'
    + '<p class="muted">These are the details that matter before publishing.</p>'
    + standardRows.join("") + '</div>'
    + '<details class="biblio-optional-book-fields"><summary>Edition, publication and catalogue details ('
    + extraRows.length + ' optional fields)</summary>'
    + '<div class="biblio-review-extra">' + extraRows.join("") + '</div></details>';

  const missing = data.missing || [];
  let warning = "";
  if (!data.configured) warning = "BIBLIO is not connected yet.";
  else if (missing.length) warning = "Before publishing: " + missing.join(", ") + ".";
  else if (data.enrichment_warning) warning = "ISBN lookup warning: " + data.enrichment_warning;
  else if (data.photo_warning) warning = "Photo warning: " + data.photo_warning;
  else warning = data.already_listed
    ? "Ready to update using the extended BIBLIO format, including the optional bibliographic fields shown above."
      + (data.book_id_locked ? " Book ID is locked because changing it after upload could leave a duplicate remote listing." : "")
    : "Ready. The extended BIBLIO format will send the optional bibliographic fields shown above.";
  $("#biblio-publish-warning").textContent = warning;

  $("#biblio-open-connections").classList.toggle("hidden", Boolean(data.configured));
  $("#biblio-edit-stock").classList.toggle("hidden", !missing.includes("available stock"));
  const publish = $("#biblio-publish-submit");
  const hardMissing = missing.filter((value) => ![
    "author", "title", "description", "price", "Book ID", "unique BIBLIO Book ID",
  ].includes(value));
  const refreshPublishState = () => {
    const unresolvedEditable = Array.from(document.querySelectorAll(".biblio-review-input[data-required='true']"))
      .some((field) => !String(field.value || "").trim());
    publish.disabled = !data.configured || hardMissing.length > 0 || unresolvedEditable;
  };
  document.querySelectorAll(".biblio-review-input").forEach((field) => {
    field.oninput = refreshPublishState;
  });
  refreshPublishState();
  publish.textContent = data.action === "update" ? "Update on BIBLIO" : "Publish to BIBLIO";
}

async function openBiblioPublish(itemId, sourceListingId = null) {
  if (!itemId) return flash("This listing is not linked to master inventory yet.", true);
  state.biblioPublish = { itemId, sourceListingId, data: null };
  $("#biblio-publish-panel").classList.remove("hidden");
  $("#biblio-publish-title").textContent = "Checking BIBLIO…";
  $("#biblio-publish-source").textContent = "";
  $("#biblio-photo-preview").classList.add("hidden");
  $("#biblio-photo-preview").innerHTML = "";
  $("#biblio-publish-fields").innerHTML = '<div class="empty">Preparing listing from Vinted, ISBN metadata and master data…</div>';
  $("#biblio-publish-warning").textContent = "";
  $("#biblio-publish-submit").disabled = true;
  $("#biblio-open-connections").classList.add("hidden");
  $("#biblio-edit-stock").classList.add("hidden");
  $("#biblio-publish-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    const suffix = sourceListingId ? "?source_listing_id=" + encodeURIComponent(sourceListingId) : "";
    const data = await api("/api/app/inventory/" + encodeURIComponent(itemId) + "/publish/biblio" + suffix);
    renderBiblioPublish(data);
  } catch (error) {
    $("#biblio-publish-fields").innerHTML = "";
    $("#biblio-publish-warning").textContent = error.message;
    flash(error.message, true);
  }
}

async function linkListingToInventory(listingId) {
  await selectView("reconcile");
  const select = $("#reconcile-listing");
  if (!select || !Array.from(select.options).some((option) => option.value === listingId)) {
    return flash("Listing could not be found in reconciliation.", true);
  }
  select.value = listingId;
  select.scrollIntoView({ behavior: "smooth", block: "center" });
  flash("Choose the physical inventory item, then click Link to master item. Cross-listing will become available after linking.");
}

function biblioListingState(sync) {
  if (!sync) return null;
  const stateValue = String(sync.state || "").toLowerCase();
  if (stateValue === "queued") return { label: "queued", cls: "queued", detail: "Waiting for worker" };
  if (stateValue === "uploading") {
    const photo = sync.photo_state === "uploading" ? " · photos uploading" : "";
    return { label: "uploading" + photo, cls: "running", detail: "Sending to BIBLIO FTP" };
  }
  if (stateValue === "error") return { label: "error", cls: "error", detail: sync.error || "FTP publication failed" };
  if (stateValue === "ftp_uploaded") {
    if (sync.photo_state === "error") {
      return { label: "FTP uploaded · photo error", cls: "warn", detail: sync.photo_error || "Inventory reached FTP; one or more photos failed" };
    }
    if (sync.photo_state === "queued" || sync.photo_state === "uploading") {
      return { label: "inventory uploaded · photos pending", cls: "running", detail: "Inventory reached FTP; photos are still being sent" };
    }
    if (sync.photo_state === "retry_scheduled") {
      return {
        label: "FTP uploaded · photo retry scheduled",
        cls: "warn",
        detail: sync.photo_error || "BIBLIO may ignore photos until the listing is active; one delayed retry is scheduled",
      };
    }
    return { label: "FTP uploaded", cls: "success", detail: "Transfer finished; BIBLIO processing is separate" };
  }
  return null;
}

function marketplaceListingBadge(listing) {
  const pill = '<span class="pill ' + esc(listing.channel) + '">' + esc(listing.channel) + "</span>";
  if (listing.channel !== "biblio") return pill;
  const stateInfo = biblioListingState(listing.biblio_sync);
  if (!stateInfo) return pill;
  const title = stateInfo.detail ? ' title="' + esc(stateInfo.detail) + '"' : "";
  return '<span class="channel-sync-stack">' + pill
    + '<span class="biblio-sync-mini ' + esc(stateInfo.cls) + '"' + title + '>'
    + esc(stateInfo.label) + "</span></span>";
}

function biblioListingDetails(row) {
  if (row.channel !== "biblio") return "";
  const details = row.biblio_details || {};
  const parts = [];
  if (details.author) parts.push("Author: " + details.author);
  if (details.condition) parts.push("Condition: " + details.condition);
  if (details.publisher) parts.push("Publisher: " + details.publisher);
  if (details.edition) parts.push("Edition: " + details.edition);
  if (details.isbn) parts.push("ISBN: " + details.isbn);
  let verification = "Submitted locally by FTP; not yet verified from a BIBLIO inventory download.";
  if (details.remote_verification_stale) {
    verification = "Remote verification is stale because this listing changed locally after the last BIBLIO download.";
  } else if (details.remote_verified) {
    if (details.remote_matches_local === true) {
      verification = "Verified in BIBLIO inventory" + (details.remote_verified_at ? " · " + when(details.remote_verified_at) : "");
    } else {
      const fields = (details.remote_mismatch_fields || []).join(", ");
      verification = "Verified in BIBLIO, but remote data differs" + (fields ? ": " + fields : "");
    }
  } else if (details.remote_missing_at) {
    verification = "Missing from the last complete BIBLIO active-inventory snapshot.";
  }
  const metadata = parts.length
    ? '<div class="sub">' + esc(parts.join(" · ")) + '</div>'
    : '<div class="sub">BIBLIO FTP listing</div>';
  return metadata + '<div class="sub">' + esc(verification) + '</div>';
}

function biblioActivityStatus(row) {
  if (!row) return { label: "Nothing sent yet", cls: "idle" };
  if (row.status === "queued") return { label: "Waiting to send", cls: "queued" };
  if (row.status === "running") {
    const stages = {
      preparing: "Preparing files",
      connecting: "Connecting to BIBLIO",
      connected: "Sending files",
      inventory_uploaded: "Book details sent",
      deletes_uploaded: "Sold-out updates sent",
      photos_uploading: "Sending photos",
    };
    return { label: stages[row.stage] || "Sending to BIBLIO", cls: "running" };
  }
  if (row.status === "error") return { label: "Could not send files", cls: "error" };
  if (row.status === "success") {
    return {
      label: (row.photo_errors || []).length ? "Some photos could not be sent" : "Files sent to BIBLIO",
      cls: (row.photo_errors || []).length ? "warn" : "success",
    };
  }
  return { label: String(row.status || "Unknown"), cls: "idle" };
}

function biblioActivityDetail(row) {
  if (!row) return "No BIBLIO transfer has been recorded yet.";
  const parts = [];
  if (row.listing_title) parts.push(row.listing_title);
  if (row.photos_only || row.mode === "photos") parts.push("Photos only");
  else if (row.full_sync || row.mode === "full") parts.push("Entire catalogue");
  else if (row.mode === "incremental") parts.push("Only changed records");
  if (row.message) parts.push(row.message);
  const inventoryDone = row.inventory_uploaded ?? (row.status === "success" ? row.active_count : null);
  if (row.inventory_total != null || inventoryDone != null) {
    parts.push("book records sent " + Number(inventoryDone || 0) + "/" + Number(row.inventory_total ?? row.active_count ?? 0));
  }
  if (row.photos_total != null) {
    parts.push("photos sent " + Number(row.photos_uploaded || 0) + "/" + Number(row.photos_total || 0));
  }
  if (Number(row.photos_skipped || 0) > 0) {
    parts.push(Number(row.photos_skipped) + " previously accepted photos skipped");
  }
  if (Number(row.photo_retry_scheduled || 0) > 0) {
    parts.push(Number(row.photo_retry_scheduled) + " automatic photo follow-up");
  }
  if (row.error) parts.push(row.error);
  return parts.join(" · ") || "BIBLIO transfer recorded.";
}

function biblioPhotoAccessProblem(info) {
  const errors = [info?.photo_error, info?.job?.error].filter(Boolean).join(" ");
  // Server/login errors require a fresh read-only connection check. Merely
  // having missing FTP receipts is not proof that a photo is absent online.
  return /BDB0004|fop_read_meta|vsftpd|FTP sync failed|login failed|authentication|permission denied|connection refused|cannot connect/i.test(errors);
}

function biblioPhotoInspectionHtml() {
  const info = state.biblioPhotoInspection;
  if (state.biblioPhotoError) return '<p class="biblio-photo-error" role="alert">' + esc(state.biblioPhotoError) + '</p>';
  if (!info) return '';
  const files = Array.isArray(info.file_progress) ? info.file_progress : [];
  const known = Number(info.biblio_source_photos || 0);
  const vinted = info.vinted_source_photos;
  const mismatch = vinted != null && Number(vinted) !== known;
  const problem = biblioPhotoAccessProblem(info);
  return '<div class="biblio-photo-review">'
    + (problem
      ? '<div class="biblio-wizard-warning" role="alert"><strong>The last BIBLIO upload failed.</strong>'
        + '<p>You can review your photos now, but check the BIBLIO connection before sending any again.</p></div>'
      : info.photo_error
        ? '<div class="biblio-wizard-warning"><strong>Some photos may not have transferred.</strong>'
          + '<p>Review what is actually displayed on BIBLIO before choosing photos to resend.</p></div>'
        : '')
    + '<p class="biblio-photo-source-title">' + esc(info.title || info.book_id) + '</p>'
    + (mismatch
      ? '<p class="biblio-wizard-warning">Vinted and staged BIBLIO photo counts differ. You can refresh prepared photos below.</p>'
      : '')
    + (files.length
      ? '<fieldset class="biblio-missing-photo-set"><legend>Select photos missing on BIBLIO</legend>'
        + '<div class="biblio-photo-choice-grid">'
        + files.map(file =>
          '<label class="biblio-photo-choice"><input type="checkbox" name="biblio-missing-photo" value="'
          + Number(file.index) + '"'
          + (state.biblioPhotoSelection.includes(Number(file.index)) ? ' checked' : '') + '>'
          + (file.preview_url
            ? '<img src="' + esc(file.preview_url) + '" alt="Source photo '
              + (Number(file.index) + 1) + '" loading="lazy">'
            : '<span class="biblio-photo-no-preview">Photo preview unavailable</span>')
          + '<strong>Photo ' + (Number(file.index) + 1) + '</strong>'
          + '</label>').join('')
        + '</div></fieldset>'
      : '<p class="biblio-wizard-warning">No prepared photos found for this book. Update prepared photos below before continuing.</p>')
    + '<details class="biblio-photo-files biblio-photo-diagnostics"><summary>Technical transfer details</summary>'
    + '<p>Saved in dashboard: ' + known
    + ' · Available on Vinted: ' + esc(vinted == null ? "unknown" : vinted)
    + ' · Last sent count: ' + esc(info.last_ftp_photo_count ?? "unrecorded") + '</p>'
    + '<p>Dashboard transfer status: ' + esc(info.photo_state || "not sent")
    + (info.last_ftp_photo_at ? ' · last FTP ' + esc(when(info.last_ftp_photo_at)) : '') + '</p>'
    + (info.photo_error ? '<p class="error">' + esc(info.photo_error) + '</p>' : '')
    + (info.job?.error ? '<p class="error">' + esc(info.job.error) + '</p>' : '')
    + '<p>' + Number(info.successful_file_transfers || 0) + ' FTP receipts · '
    + Number(info.unconfirmed_file_transfers || 0) + ' files without a receipt</p>'
    + files.map(file => '<p>' + esc(file.filename) + ': '
      + (file.sent_to_ftp ? 'Previously accepted by FTP' : 'No matching successful FTP receipt') + '</p>').join('')
    + '</details></div>';
}

function biblioPhotoSelectedIndices() {
  return $$(".biblio-missing-photo-set input:checked").map(input => Number(input.value))
    .filter(Number.isInteger);
}

function setBiblioPhotoStep(step) {
  if (!["choose", "review", "confirm", "done"].includes(step)) return;
  state.biblioPhotoStep = step;
  const progress = ["choose", "review", "confirm", "done"];
  $$(".biblio-progress-item").forEach(item => {
    const current = item.dataset.biblioProgress === step;
    item.classList.toggle("is-complete",
      progress.indexOf(item.dataset.biblioProgress) < progress.indexOf(step));
    if (current) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
  const stages = {choose:"#biblio-photo-choose-step",review:"#biblio-photo-review-step",
    confirm:"#biblio-photo-confirm-step",done:"#biblio-photo-done-step"};
  Object.entries(stages).forEach(([name, selector]) => {
    const element = $(selector);
    if (element) element.classList.toggle("hidden", name !== step);
  });
  if (step === "review") {
    const count = biblioPhotoSelectedIndices().length;
    const countLabel = $("#biblio-photo-selected-count");
    if (countLabel) countLabel.textContent = count
      ? count + " photo" + (count === 1 ? "" : "s") + " selected"
      : "Select the photos you want to send";
    const next = $("#biblio-send-selected-photos");
    if (next) next.disabled = !state.biblioPhotoInspection?.active || !count;
  }
  if (step === "confirm") {
    const selected = state.biblioPhotoSelection;
    const summary = $("#biblio-photo-confirm-summary");
    if (summary) summary.textContent = selected.length + " photo"
      + (selected.length === 1 ? "" : "s") + " for "
      + (state.biblioPhotoInspection?.title || state.biblioPhotoTarget);
    const check = biblioPhotoAccessProblem(state.biblioPhotoInspection);
    const gate = $("#biblio-photo-connection-gate");
    if (gate) gate.classList.toggle("hidden", !check);
    const send = $("#biblio-confirm-selected-photos");
    if (send) {
      send.disabled = !state.biblioPhotoInspection?.active || !selected.length
        || (check && !state.biblioPhotoConnectionChecked);
      send.textContent = "Send " + selected.length + " photo" + (selected.length === 1 ? "" : "s");
    }
  }
}

async function loadBiblioPhotoChoices() {
  const select = $("#biblio-photo-book-select");
  if (!select) return;
  if (state.biblioBookChoices === null) {
    select.innerHTML = '<option value="">Loading your BIBLIO books…</option>';
    try {
      const response = await api("/api/app/listings?channel=biblio");
      state.biblioBookChoices = (response.listings || [])
        .filter(book => book.status === "active" && Number(book.quantity || 0) > 0)
        .sort((a,b) => String(a.title || "").localeCompare(String(b.title || "")));
    } catch (error) {
      select.innerHTML = '<option value="">Could not load books. Enter a Book ID below.</option>';
      return;
    }
  }
  select.innerHTML = '<option value="">Choose a book by title…</option>'
    + state.biblioBookChoices.map(book =>
      '<option value="' + esc(book.external_id) + '"'
      + (state.biblioPhotoTarget === book.external_id ? ' selected' : '') + '>'
      + esc(book.title || "Untitled") + ' (' + esc(book.external_id) + ')</option>'
    ).join("");
}

function resetBiblioPhotoInspection(value) {
  state.biblioPhotoTarget = value;
  if (value !== state.biblioPhotoInspection?.book_id) {
    state.biblioPhotoInspection = null;
    state.biblioPhotoError = "";
    state.biblioPhotoSelection = [];
    state.biblioPhotoConnectionChecked = false;
    setBiblioPhotoStep("choose");
  }
}

async function inspectBiblioPhotoTarget() {
  const field = $("#biblio-photo-book-id");
  const target = (field?.value || "").trim();
  state.biblioPhotoTarget = target;
  state.biblioPhotoError = "";
  state.biblioPhotoInspection = null;
  state.biblioPhotoConnectionChecked = false;
  if (!target) {
    state.biblioPhotoError = "Choose a book to continue.";
  } else {
    try {
      state.biblioPhotoInspection = await api(
        "/api/app/connectors/biblio/photo-status?book_id=" + encodeURIComponent(target)
      );
    } catch (error) {
      state.biblioPhotoError = "Could not load photos: " + error.message;
    }
  }
  const report = $("#biblio-photo-inspection");
  if (report) report.innerHTML = biblioPhotoInspectionHtml();
  state.biblioPhotoSelection = [];
  $$(".biblio-missing-photo-set input[type=checkbox]").forEach(input => {
    input.onchange = () => {
      state.biblioPhotoSelection = biblioPhotoSelectedIndices();
      setBiblioPhotoStep("review");
    };
  });
  const retry = $("#biblio-retry-listing-photos");
  if (retry) retry.disabled = !state.biblioPhotoInspection?.active
    || !(state.biblioPhotoInspection.biblio_source_photos || state.biblioPhotoInspection.vinted_source_photos);
  const selective = $("#biblio-retry-failed-photos");
  if (selective) selective.disabled = !state.biblioPhotoInspection?.active
    || !state.biblioPhotoInspection?.photo_error
    || !(state.biblioPhotoInspection?.successful_file_transfers > 0)
    || !(state.biblioPhotoInspection?.unconfirmed_file_transfers > 0);
  if (state.biblioPhotoInspection) setBiblioPhotoStep("review");
  else {
    setBiblioPhotoStep("choose");
    const error = $("#biblio-photo-choose-error");
    if (error) error.textContent = state.biblioPhotoError;
  }
}

function renderBiblioActivity(activity, operational) {
  const runs = activity?.runs || [];
  const photoHelp = operational
    ? '<details class="biblio-task-panel biblio-photos-panel"'
      + (state.biblioPhotoExpanded ? ' open' : '') + '>'
      + '<summary><span><strong>Check a book’s photos</strong><small>Compare, select and send</small></span></summary>'
      + '<div class="biblio-task-inner biblio-photo-wizard">'
      + '<div class="biblio-photo-progress" role="list" aria-label="Photo repair progress">'
      + '<span role="listitem" class="biblio-progress-item" data-biblio-progress="choose"><span class="biblio-progress-number" aria-hidden="true">1</span>Choose book</span>'
      + '<span role="listitem" class="biblio-progress-item" data-biblio-progress="review"><span class="biblio-progress-number" aria-hidden="true">2</span>Select photos</span>'
      + '<span role="listitem" class="biblio-progress-item" data-biblio-progress="confirm"><span class="biblio-progress-number" aria-hidden="true">3</span>Confirm</span>'
      + '</div>'
      + '<div id="biblio-photo-choose-step" class="biblio-photo-stage'
      + (state.biblioPhotoStep !== "choose" ? ' hidden' : '') + '">'
      + '<p class="biblio-photo-step-count">Step 1 of 3</p><h3>Choose the book to check</h3>'
      + '<label class="biblio-field-label" for="biblio-photo-book-select">Choose a BIBLIO book</label>'
      + '<select id="biblio-photo-book-select"><option value="">Loading books when opened…</option></select>'
      + '<details class="biblio-photo-manual-id"><summary>Enter a book ID instead</summary>'
      + '<input id="biblio-photo-book-id" aria-label="BIBLIO Book ID" placeholder="BIBLIO Book ID" value="'
      + esc(state.biblioPhotoTarget) + '"></details>'
      + '<p id="biblio-photo-choose-error" class="error" role="alert"></p>'
      + '<button id="biblio-inspect-photos" class="btn primary" type="button">Continue →</button>'
      + '</div>'
      + '<div id="biblio-photo-review-step" class="biblio-photo-stage'
      + (state.biblioPhotoStep !== "review" ? ' hidden' : '') + '">'
      + '<p class="biblio-photo-step-count">Step 2 of 3</p><h3>Select missing photos</h3>'
      + '<p class="muted">Compare with the book on BIBLIO, then select only photos that need to be sent. '
      + 'This dashboard cannot see BIBLIO’s published photos.</p>'
      + '<div id="biblio-photo-inspection" role="status" aria-live="polite">' + biblioPhotoInspectionHtml() + '</div>'
      + '<div class="biblio-wizard-actions">'
      + '<button id="biblio-photo-back-to-book" class="btn" type="button">← Change book</button>'
      + '<span id="biblio-photo-selected-count" class="muted">Select photos to continue</span>'
      + '<button id="biblio-send-selected-photos" class="btn primary" type="button" disabled>Review selection →</button>'
      + '</div>'
      + '<details class="biblio-photo-source-tools"><summary>Are these the wrong source photos?</summary>'
      + '<p>Replace prepared photos from the last saved Vinted listing. No Vinted scan or BIBLIO upload.</p>'
      + '<button id="biblio-refresh-photo-sources" class="btn" type="button">Use saved Vinted photos</button>'
      + '</details>'
      + '<details class="biblio-photo-advanced"><summary>Other photo recovery options</summary>'
      + '<p class="muted">These can resend images already transferred. Use only if selecting individual photos does not help.</p>'
      + '<div class="actions biblio-photo-recovery-controls">'
      + '<button id="biblio-retry-failed-photos" class="btn" type="button" disabled>Retry files without an FTP receipt…</button>'
      + '<button id="biblio-retry-listing-photos" class="btn" type="button" disabled>Resend every photo for this book…</button>'
      + '</div></details>'
      + '</div>'
      + '<div id="biblio-photo-confirm-step" class="biblio-photo-stage'
      + (state.biblioPhotoStep !== "confirm" ? ' hidden' : '') + '">'
      + '<p class="biblio-photo-step-count">Step 3 of 3</p><h3>Send these photos?</h3>'
      + '<p id="biblio-photo-confirm-summary" class="biblio-photo-confirm-summary"></p>'
      + '<p>Only the selected photos will be queued. The book listing and all other photos will stay unchanged.</p>'
      + '<div id="biblio-photo-connection-gate" class="biblio-wizard-warning hidden">'
      + '<strong>Previous upload failed. Check access first.</strong>'
      + '<p>Even a successful login check does not guarantee BIBLIO will process these photos.</p>'
      + '<button id="biblio-photo-check-connection" class="btn" type="button">Check BIBLIO connection</button>'
      + '<p id="biblio-photo-connection-result" role="status" aria-live="polite"></p>'
      + '</div>'
      + '<details class="biblio-photo-source-tools"><summary>How BIBLIO handles multiple photos</summary>'
      + '<p>Additional images require your BIBLIO seller account to support BookID.jpg, BookID_1.jpg naming. '
      + '<a href="https://help.biblio.com/en/support/solutions/articles/70000339419" target="_blank" rel="noopener noreferrer">BIBLIO instructions</a>.</p>'
      + '<p>Transferring a file does not confirm publication; allow processing time before repeating uploads.</p>'
      + '</details>'
      + '<div class="biblio-wizard-actions">'
      + '<button id="biblio-photo-back-to-review" class="btn" type="button">← Change selection</button>'
      + '<button id="biblio-confirm-selected-photos" class="btn primary" type="button" disabled>Send selected photos</button>'
      + '</div></div>'
      + '<div id="biblio-photo-done-step" class="biblio-photo-stage'
      + (state.biblioPhotoStep !== "done" ? ' hidden' : '') + '" role="status" aria-live="polite">'
      + '<h3>Photos queued</h3>'
      + '<p>Selected photos have been scheduled for transfer. BIBLIO has not confirmed that they are visible yet.</p>'
      + '<p>Check the upload status below, then check the book on BIBLIO. Avoid sending the same photos again while processing.</p>'
      + '<div class="biblio-wizard-actions">'
      + '<button id="biblio-photo-done-another" class="btn" type="button">Check another book</button>'
      + '<button id="biblio-photo-done-activity" class="btn primary" type="button">View upload status</button>'
      + '</div></div></div></details>'
    : '';
  const fileHistory = runs.map((run) => {
    const state = biblioActivityStatus(run);
    const photos = (run.photo_results || []).length
      ? '<details class="biblio-photo-files"><summary>See individual photo transfer results (' + run.photo_results.length + ')</summary>'
        + run.photo_results.map(photo => '<div class="' + (photo.status === "error" ? "error" : "muted") + '">'
          + esc(photo.filename) + ' · ' + esc(photo.status === "error" ? "Transfer failed" : "Sent to BIBLIO") + '</div>').join("") + '</details>'
      : "";
    return '<article class="biblio-activity-run"><div><strong>' + esc(state.label) + '</strong><time>' + esc(when(run.started_at)) + '</time></div>'
      + '<p>' + esc(biblioActivityDetail(run)) + '</p>'
      + ((run.photo_errors || []).length ? '<p class="error">' + esc(run.photo_errors.join(" · ")) + '</p>' : '')
      + photos + '</article>';
  }).join("");
  const history = '<details class="biblio-task-panel biblio-history-panel"'
    + (state.biblioActivityExpanded ? ' open' : '') + '><summary>'
    + '<span><strong>Past BIBLIO uploads</strong><small>Review previous transfers if something is missing</small></span>'
    + '</summary><div class="biblio-task-inner">'
    + '<div class="connector-context-note"><strong>Transfers are not publication</strong>'
    + '<span>BIBLIO may take time to show new books and photos. The dashboard schedules one later photo follow-up when needed.</span></div>'
    + '<div class="biblio-activity-history">' + (fileHistory || '<p>No transfers have been recorded yet.</p>') + '</div>'
    + '</div></details>';
  const advanced = operational
    ? '<details class="biblio-task-panel biblio-recovery-panel"'
      + (state.biblioRecoveryExpanded ? ' open' : '') + '><summary>'
      + '<span><strong>Other troubleshooting</strong><small>Only for unusual problems affecting many books</small></span></summary>'
      + '<div class="biblio-task-inner">'
      + '<div class="biblio-recovery-row"><div><strong>Resend all photos</strong><p>Reuploads pictures for every active BIBLIO book. Use the one-book tool above for a single missing image.</p></div>'
      + '<button class="btn biblio-retry-photos" type="button">Resend all photos…</button></div>'
      + '<div class="biblio-recovery-row"><div><strong>Resend the entire catalogue</strong><p>Reuploads every active listing, updates and photos, even if nothing has changed. Usually unnecessary.</p></div>'
      + '<button class="btn biblio-full-sync" type="button">Resend all listings…</button></div>'
      + '<p class="biblio-user-note">Only use these recovery actions for a confirmed bulk-upload problem.</p>'
      + '</div></details>'
    : '';
  return '<div class="biblio-human-workflow">'
    + photoHelp + history + advanced
    + '</div>';
}

async function inspectInventoryRelationships() {
  const button = $("#inventory-check-relations");
  const target = $("#inventory-relation-report");
  button.disabled = true;
  target.classList.remove("hidden");
  target.textContent = "Inspecting relationships…";
  try {
    const result = await api("/api/app/inventory/relationship-audit");
    const conflicts = result.shared_marketplace_skus || [];
    const orphan = result.unlinked_listings || [];
    const multiple = result.multi_active_same_market || [];
    const candidates = result.duplicate_candidates || [];
    const provisional = result.provisional || [];
    const issues = [
      ...conflicts.map(row => 'SKU ' + row.sku + ' occurs across ' + row.item_ids.length + ' master records'),
      ...multiple.map(row => row.channel + ': ' + row.external_ids.length + ' active listings linked to one item'),
      ...orphan.map(row => row.channel + ' / ' + row.external_id + ' has no master stock reference'),
    ];
    target.innerHTML = '<div class="inventory-relation-counts">'
      + '<span><strong>' + Number(result.physical || 0) + '</strong> confirmed stock records</span>'
      + '<span><strong>' + provisional.length + '</strong> provisional imports</span>'
      + '<span><strong>' + Number(result.legacy_unclassified || 0) + '</strong> legacy unclassified</span>'
      + '<span><strong>' + candidates.length + '</strong> potential duplicate pairs</span>'
      + '<span><strong>' + orphan.length + '</strong> unlinked listings</span>'
      + '</div>'
      + '<p class="muted">Read-only. Matching SKUs, ISBNs and titles do not prove that listings describe one physical copy.</p>'
      + (issues.length ? '<ul class="inventory-relation-issues">' + issues.slice(0, 12).map(issue => '<li>' + esc(issue) + '</li>').join("")
        + (issues.length > 12 ? '<li>…and ' + (issues.length - 12) + ' more</li>' : '') + '</ul>' : '')
      + (provisional.length || orphan.length || candidates.length || issues.length
        ? '<button class="btn inventory-open-reconcile" type="button">Review possible matches</button>' : '');
    const reconcile = $(".inventory-open-reconcile");
    if (reconcile) reconcile.onclick = () => selectView("reconcile");
  } catch (error) {
    target.textContent = "Relationship audit failed: " + error.message;
  } finally {
    button.disabled = false;
  }
}

function renderStoreStockAudit(data) {
  const root = $("#store-stock-audit-results");
  const progress = $("#store-stock-audit-progress");
  const button = $("#store-stock-audit-start");
  const job = data.job;
  const results = Array.isArray(data.results) ? data.results : [];
  const counts = data.counts || {};
  const checked = results.length;
  const running = job && ["queued", "running"].includes(job.status);
  button.disabled = Boolean(running) || Number(data.eligible || 0) === 0
    || Number(data.eligible || 0) > Number(data.limit || 100);
  progress.textContent = !job
    ? Number(data.eligible || 0) + " eligible store listing(s)"
    : running
      ? "Checking " + checked + " of " + Number(data.eligible || 0) + "…"
      : job.status === "error"
        ? "Check stopped. Review completed results and retry."
        : "Last check completed " + when(job.completed_at);
  const issues = results.filter(row => row.state !== "matched");
  const matches = results.filter(row => row.state === "matched");
  const heading = '<p class="store-stock-audit-summary"><strong>'
    + Number(counts.mismatch || 0) + ' different</strong> · '
    + Number(counts.error || 0) + ' could not be checked · '
    + Number(counts.matched || 0) + ' matched'
    + ((counts.skipped || 0) + (counts.changed || 0)
      ? ' · ' + Number((counts.skipped || 0) + (counts.changed || 0)) + ' needs review'
      : "") + '</p>';
  const labels = {
    mismatch: "Stock differs", error: "Check failed",
    changed: "Changed during check", skipped: "Needs linking review",
    matched: "Matches",
  };
  const issueRows = issues.map(row => {
    const known = Number.isInteger(row.remote_quantity);
    const quantities = known
      ? "Store " + row.remote_quantity + " · Dashboard " + row.local_quantity
      : "Dashboard " + row.local_quantity;
    return '<div class="store-stock-audit-row"><div class="store-stock-audit-copy">'
      + '<strong>' + esc(row.title) + '</strong><span>'
      + esc(row.channel.toUpperCase()) + ' · ' + esc(quantities)
      + '</span><span class="store-stock-audit-' + esc(row.state) + '">'
      + esc(labels[row.state] || "Review") + '</span>'
      + (row.message ? '<small>' + esc(row.message) + '</small>' : "")
      + '</div><button class="btn store-stock-audit-open" type="button" data-item="'
      + esc(row.item_id) + '">Review item</button></div>';
  }).join("");
  root.innerHTML = !job
    ? '<p class="muted">No store stock check has been run yet.</p>'
    : heading
      + (issues.length
        ? '<div class="store-stock-audit-issues">' + issueRows + '</div>'
        : (running ? '<p class="muted">No discrepancies found so far.</p>'
          : '<p class="muted">No discrepancies recorded in this check.</p>'))
      + (matches.length
        ? '<details class="store-stock-audit-matches"><summary>'
          + matches.length + ' matching listing(s)</summary><p class="muted">'
          + matches.map(row => esc(row.title) + ' (' + esc(row.channel) + ')').join(" · ")
          + '</p></details>'
        : "");
  $$(".store-stock-audit-open").forEach(button => {
    button.onclick = () => openItemMarketplaces(button.dataset.item);
  });
}

async function loadStoreStockAudit() {
  if (state.storeStockAuditTimer) {
    clearTimeout(state.storeStockAuditTimer);
    state.storeStockAuditTimer = null;
  }
  const panel = $("#store-stock-audit-panel");
  if (!panel?.open || state.view !== "inventory") return;
  try {
    const data = await api("/api/app/inventory/store-stock-audit");
    if (!panel.open || state.view !== "inventory") return;
    renderStoreStockAudit(data);
    if (data.job && ["queued", "running"].includes(data.job.status)) {
      state.storeStockAuditTimer = setTimeout(loadStoreStockAudit, 2500);
    }
  } catch (error) {
    $("#store-stock-audit-progress").textContent = "Unable to load results";
    $("#store-stock-audit-results").textContent = error.message;
  }
}

$("#store-stock-audit-panel").addEventListener("toggle", () => {
  if ($("#store-stock-audit-panel").open) {
    loadStoreStockAudit();
  } else if (state.storeStockAuditTimer) {
    clearTimeout(state.storeStockAuditTimer);
    state.storeStockAuditTimer = null;
  }
});
$("#store-stock-audit-start").onclick = async () => {
  const button = $("#store-stock-audit-start");
  button.disabled = true;
  try {
    const queued = await api("/api/app/inventory/store-stock-audit", {method:"POST"});
    flash("Checking " + Number(queued.eligible || 0)
      + " linked listings. Store quantities will not be changed.");
    await loadStoreStockAudit();
  } catch (error) {
    flash(error.message, true);
    button.disabled = false;
  }
};

let inventoryRequestSequence = 0;
async function inventory() {
   const sequence = ++inventoryRequestSequence;
  const category = globalThis.CategoryTables?.category("inventory", state.me,
    () => inventory().catch(error => flash(error.message, true))) || "";
  const q = encodeURIComponent($("#inventory-q").value.trim());
  const status = encodeURIComponent($("#inventory-status").value);
  const data = await api("/api/app/inventory?q=" + q + "&status=" + status + "&category=" + encodeURIComponent(category));
  // Search requests may finish out of order. Never allow an older query to
  // overwrite the rows for the latest input and make the table appear to jump.
  if (sequence !== inventoryRequestSequence) return;
  state.inventoryItems = data.items || [];
  const costFilter = $("#inventory-cost").value;
  const visibleItems = state.inventoryItems.filter((item) => {
    if (category && item.category !== category) return false;
    if (costFilter === "missing") return item.cost_cents == null;
    if (costFilter === "recorded") return item.cost_cents != null;
    return true;
  });
  $("#inventory-count").textContent = visibleItems.length
    + " shown" + (visibleItems.length !== state.inventoryItems.length ? " of " + state.inventoryItems.length : "");

  let inventoryMarkup = visibleItems.length
    ? '<table><thead><tr><th><input id="inventory-select-all" type="checkbox" aria-label="Select all"></th><th>Item</th><th>SKU</th><th>Category</th><th>Qty</th><th>Location</th><th>Cost</th><th>Ask</th><th>Margin</th><th>Channels</th><th>Status</th><th>Actions</th></tr></thead><tbody>'
      + visibleItems.map((item) =>
        '<tr><td><input class="inventory-select" type="checkbox" data-id="' + esc(item.id) + '" aria-label="Select ' + esc(item.title) + '"></td>'
        + '<td><div class="title">' + esc(item.title) + '</div><div class="sub">'
        + [item.condition, item.attributes?.author, item.attributes?.brand, item.attributes?.size, item.attributes?.vinted_category]
          .filter(Boolean).map(esc).join(" · ")
        + '</div></td>'
        + '<td>' + esc(item.sku)
        + '<div class="sub">' + esc(item.stock_authority === "physical" ? "Confirmed stock"
          : item.stock_authority === "provisional" ? "Provisional import" : "Legacy · unclassified") + '</div>'
        + "</td><td>" + esc(item.category)
        + "</td><td>" + item.quantity + "</td><td>" + esc(item.location || "—")
        + "</td><td>" + money(item.cost_cents, item.currency)
        + (item.attributes?.cost_source
          ? '<div class="sub">' + esc(
            item.attributes.cost_source === "vinted_purchase"
              ? "Vinted purchase" + (item.attributes.cost_source_adjusted ? " · adjusted" : "")
              : ["default_listing","default_book"].includes(item.attributes.cost_source) ? "Listing default (estimated)"
              : item.attributes.cost_source
          ) + "</div>"
          : "")
        + "</td><td>" + money(item.effective_ask_cents, item.currency)
        + (item.effective_ask_source === "marketplace" ? '<div class="sub">marketplace</div>' : "")
        + "</td><td>" + money(item.potential_margin_cents, item.currency)
        + "</td><td>"
        + ((item.listings || []).map((listing) =>
          marketplaceListingBadge(listing)
        ).join(" ") || "—")
        + "</td><td>" + esc(item.status) + '</td><td class="row-actions">'
        + inventoryCrossListAction(item)
        + '<button class="btn edit-item" data-id="' + item.id + '">Edit</button>'
        + '<button class="btn" type="button" data-reseller-action="item" data-id="'+esc(item.id)+'">'+(item.category==="bag"?"Restoration":"Costs")+'</button></td></tr>'
      ).join("")
      + "</tbody></table>"
    : '<div class="empty">No inventory yet. Add an item or import a file.</div>';
  inventoryMarkup = globalThis.CategoryTables?.markup("inventory", inventoryMarkup, visibleItems,
    {edit: async (id, field, value) => {
      await api("/api/app/inventory/" + encodeURIComponent(id) + "/field", {method:"PATCH", body:JSON.stringify({field,value})});
      invalidateListingFeeds();
      await inventory();
    }, error: error => flash(error.message, true)}) || inventoryMarkup;
  replaceStableTable("#inventory-table", inventoryMarkup, {preserveSelection: true});

  document.querySelectorAll(".edit-item").forEach((button) => {
    button.onclick = () => openItemForm(state.inventoryItems.find((item) => item.id === button.dataset.id));
  });
  bindCrossListButtons();
  $$(".item-marketplaces").forEach(button => {
    button.onclick = () => openItemMarketplaces(button.dataset.itemId);
  });
  $$(".inventory-select").forEach((box) => { box.onchange = updateInventorySelection; });
  const selectAll = $("#inventory-select-all");
  if (selectAll) {
    selectAll.onchange = () => {
      $$(".inventory-select").forEach((box) => { box.checked = selectAll.checked; });
      updateInventorySelection();
    };
  }
  updateInventorySelection();
  if ($("#store-stock-audit-panel").open && !state.storeStockAuditTimer) loadStoreStockAudit();
  // Do not rebuild this table on a timer while a marketplace upload runs.
  // An explicit Refresh stock action keeps the user's scroll/selection stable.
}

$("#inventory-refresh").onclick = async () => {
  const button = $("#inventory-refresh");
  button.disabled = true;
  try { await inventory(); }
  catch (error) { flash("Could not refresh stock: " + error.message, true); }
  finally { button.disabled = false; }
};

$("#close-cross-list").onclick = () => {
  state.crossList = null;
  $("#cross-list-panel").classList.add("hidden");
};

$("#close-biblio-publish").onclick = () => {
  state.biblioPublish = null;
  $("#biblio-publish-panel").classList.add("hidden");
};
$("#biblio-open-connections").onclick = () => selectView("connector-biblio");
$("#biblio-edit-stock").onclick = () => {
  const itemId = state.biblioPublish?.itemId;
  const item = state.inventoryItems.find((row) => row.id === itemId);
  if (!item) return flash("Inventory item could not be found.", true);
  $("#biblio-publish-panel").classList.add("hidden");
  openItemForm(item);
  flash("Set the physical stock quantity, save, then publish to BIBLIO.");
};
$("#biblio-publish-submit").onclick = async () => {
  const current = state.biblioPublish;
  if (!current?.itemId) return;
  const button = $("#biblio-publish-submit");
  if (button.disabled) return;
  const payload = { source_listing_id: current.sourceListingId || null };
  document.querySelectorAll(".biblio-review-input").forEach((field) => {
    const value = String(field.value || "").trim();
    const required = field.dataset.required === "true";
    if (!value && required) return;
    if (field.dataset.field === "price_cents") {
      if (value) payload.price_cents = Math.round(Number(value) * 100);
    } else if (field.dataset.field === "pages") {
      payload.pages = value === "" ? null : Number(value);
    } else if (field.dataset.type === "boolean") {
      payload[field.dataset.field] = value === "" ? null : value === "true";
    } else {
      payload[field.dataset.field] = value;
    }
  });
  button.disabled = true;
  button.textContent = "Queueing BIBLIO…";
  try {
    const result = await api("/api/app/inventory/" + encodeURIComponent(current.itemId) + "/publish/biblio", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    flash("BIBLIO listing and available Vinted photos queued for FTP publication.");
    $("#biblio-publish-panel").classList.add("hidden");
    state.biblioPublish = null;
    await inventory();
  } catch (error) {
    flash(error.message, true);
    button.disabled = false;
    button.textContent = current.data.action === "update" ? "Update on BIBLIO" : "Publish to BIBLIO";
  }
};

function averageCostPayload(preview = true) {
  const input = $("#inventory-average-cost-value");
  const value = Number(input.value);
  const currency = $("#inventory-average-cost-currency").value.trim().toUpperCase();
  if (input.value.trim() === "" || !Number.isFinite(value) || value < 0
      || !/^\d+(?:\.\d{1,2})?$/.test(input.value.trim())) {
    throw new Error("Enter a valid average cost with at most two decimals.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Enter a three-letter currency.");
  return {
    cost_cents: Math.round(value * 100),
    currency,
    scope: $("#inventory-average-cost-scope").value,
    overwrite_existing: $("#inventory-average-cost-overwrite").checked,
    preview,
  };
}

let averageCostPreview = null;
function invalidateAverageCostPreview() {
  averageCostPreview = null;
  $("#inventory-average-cost-apply").disabled = true;
  $("#inventory-average-cost-preview").textContent = "Preview the affected items before applying.";
}
$("#inventory-average-cost-open").onclick = () => {
  const form = $("#inventory-average-cost-form");
  form.classList.remove("hidden");
  $("#inventory-average-cost-open").setAttribute("aria-expanded", "true");
  invalidateAverageCostPreview();
  form.scrollIntoView({behavior:"smooth",block:"start"});
  $("#inventory-average-cost-value").focus({preventScroll:true});
};
$("#inventory-average-cost-close").onclick = () => {
  $("#inventory-average-cost-form").classList.add("hidden");
  $("#inventory-average-cost-open").setAttribute("aria-expanded", "false");
};
["inventory-average-cost-value", "inventory-average-cost-currency",
 "inventory-average-cost-scope", "inventory-average-cost-overwrite"].forEach((id) => {
  $("#" + id).addEventListener("input", invalidateAverageCostPreview);
  $("#" + id).addEventListener("change", invalidateAverageCostPreview);
});
$("#inventory-average-cost-preview-btn").onclick = async () => {
  const button = $("#inventory-average-cost-preview-btn");
  let payload;
  try { payload = averageCostPayload(); } catch (error) { return flash(error.message, true); }
  button.disabled = true;
  try {
    const result = await api("/api/app/inventory/average-cost", {
      method:"POST", body:JSON.stringify(payload),
    });
    if (JSON.stringify(averageCostPayload()) !== JSON.stringify(payload)) return;
    averageCostPreview = {payload, result};
    $("#inventory-average-cost-preview").textContent =
      result.eligible_items + " items (" + result.affected_units + " units) × "
      + money(payload.cost_cents, payload.currency) + " = "
      + money(result.estimated_cost_cents, payload.currency)
      + " estimated acquisition value. "
      + result.already_costed + " already costed; "
      + result.other_currency + " other-currency items excluded.";
    $("#inventory-average-cost-apply").disabled = result.eligible_items === 0;
  } catch (error) { flash(error.message, true); }
  finally { button.disabled = false; }
};
$("#inventory-average-cost-form").onsubmit = async (event) => {
  event.preventDefault();
  const preview = averageCostPreview;
  let payload;
  try { payload = averageCostPayload(false); } catch (error) { return flash(error.message, true); }
  if (!preview || JSON.stringify({...payload,preview:true}) !== JSON.stringify(preview.payload)) {
    return flash("Preview the current settings before applying.", true);
  }
  if (!window.confirm("Assign " + money(payload.cost_cents,payload.currency)
      + " per unit to " + preview.result.eligible_items + " inventory items?"
      + (payload.overwrite_existing ? " Existing purchase costs WILL be replaced." : ""))) return;
  const button = $("#inventory-average-cost-apply");
  button.disabled = true;
  try {
    const result = await api("/api/app/inventory/average-cost", {
      method:"POST", body:JSON.stringify(payload),
    });
    flash("Assigned average cost to " + result.updated + " items.");
    invalidateAverageCostPreview();
    $("#inventory-average-cost-form").classList.add("hidden");
    $("#inventory-average-cost-open").setAttribute("aria-expanded", "false");
    await inventory();
  } catch (error) {
    flash(error.message, true);
    invalidateAverageCostPreview();
  }
};

$("#bulk-edit").onclick = () => {
  if (!selectedInventoryIds().length) return;
  $("#bulk-form").reset();
  const fieldSelector=$("#bulk-attribute-field");
  if(fieldSelector){
    fieldSelector.replaceChildren(new Option("Leave unchanged",""));
    for(const field of globalThis.CategoryTables?.bulkFields() || [])
      fieldSelector.append(new Option(field.label,field.key));
  }
  $("#bulk-form").classList.remove("hidden");
  $("#bulk-form").scrollIntoView({ behavior: "smooth", block: "start" });
};

$("#cancel-bulk").onclick = () => $("#bulk-form").classList.add("hidden");

$("#bulk-form").onsubmit = async (event) => {
  event.preventDefault();
  const itemIds = selectedInventoryIds();
  if (!itemIds.length) return flash("Select at least one inventory item.", true);
  const raw = Object.fromEntries(new FormData(event.currentTarget));
  const payload = { item_ids: itemIds };
  if (raw.category) payload.category = raw.category;
  if (raw.condition) payload.condition = raw.condition;
  if (raw.location) payload.location = raw.location;
  if (raw.currency) payload.currency = raw.currency.trim().toUpperCase();
  if (raw.status) payload.status = raw.status;
  if (raw.cost !== "") payload.cost_cents = Math.round(Number(raw.cost) * 100);
  if (raw.price !== "") payload.default_price_cents = Math.round(Number(raw.price) * 100);
  if (raw.attribute_field) {
    if (!raw.attribute_clear && !String(raw.attribute_value || "").trim()) return flash("Enter a field value or choose Clear.",true);
    payload.attribute_fields = {[raw.attribute_field]:raw.attribute_clear ? null : raw.attribute_value};
  }
  if (Object.keys(payload).length === 1) return flash("Choose at least one field to update.", true);
  try {
    const result = await api("/api/app/inventory/bulk", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    flash("Updated " + result.updated + " inventory item" + (result.updated === 1 ? "." : "s."));
    invalidateListingFeeds();
    $("#bulk-form").classList.add("hidden");
    await inventory();
  } catch (error) {
    flash(error.message, true);
  }
};

let inventorySearchTimer = null;
$("#inventory-q").oninput = () => {
  clearTimeout(inventorySearchTimer);
  inventorySearchTimer = setTimeout(() => {
    inventory().catch(error => flash(error.message, true));
  }, 220);
};
$("#inventory-status").onchange = () => inventory().catch((error) => flash(error.message, true));
$("#inventory-cost").onchange = () => inventory().catch((error) => flash(error.message, true));
$("#inventory-reset").onclick = () => {
  $("#inventory-q").value = "";
  $("#inventory-status").value = "";
  $("#inventory-cost").value = "";
  globalThis.CategoryTables?.resetCategory("inventory");
  inventory().catch((error) => flash(error.message, true));
};
function resetStockIntakeRuntime() {
  stopBarcodeCamera();
  state.stockIntakeQueue = [];
  state.stockIntakeRestored = false;
  state.stockEnrichmentQueue = [];
  state.stockEnrichmentQueued.clear();
}

function stockIntakeDefaults() {
  return {
    location: String($("#stock-default-location")?.value || "").trim(),
    condition: String($("#stock-default-condition")?.value || "").trim(),
    cost: String($("#stock-default-cost")?.value || "").trim(),
    price: String($("#stock-default-price")?.value || "").trim(),
    currency: String($("#stock-default-currency")?.value || "EUR").trim().toUpperCase() || "EUR",
  };
}

function stockLocalId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return "scan-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function stockSessionKey() {
  const workspace = state.me?.workspace?.id || state.me?.workspace?.slug || "default";
  return "reseller-dashboard:stock-intake:" + workspace;
}

function stockModeKey() {
  const workspace = state.me?.workspace?.id || state.me?.workspace?.slug || "default";
  return "reseller-dashboard:stock-intake-mode:" + workspace;
}

function persistStockIntakeSession() {
  try {
    localStorage.setItem(stockSessionKey(), JSON.stringify({
      queue: state.stockIntakeQueue,
      defaults: stockIntakeDefaults(),
      saved_at: new Date().toISOString(),
    }));
  } catch {}
}

function persistStockIntakeMode(mode) {
  try {
    localStorage.setItem(stockModeKey(), mode);
  } catch {}
}

function lastStockIntakeMode() {
  try {
    return localStorage.getItem(stockModeKey()) || "";
  } catch {
    return "";
  }
}

function restoreStockIntakeSession() {
  if (state.stockIntakeRestored) return;
  state.stockIntakeRestored = true;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(stockSessionKey()) || "null");
  } catch {}
  if (!saved || typeof saved !== "object") return;

  const defaults = saved.defaults || {};
  if ($("#stock-default-location")) $("#stock-default-location").value = defaults.location || "";
  if ($("#stock-default-condition")) $("#stock-default-condition").value = defaults.condition || "";
  if ($("#stock-default-cost")) $("#stock-default-cost").value = defaults.cost || "";
  if ($("#stock-default-price")) $("#stock-default-price").value = defaults.price || "";
  if ($("#stock-default-currency")) $("#stock-default-currency").value = defaults.currency || "EUR";

  const rows = Array.isArray(saved.queue) ? saved.queue.slice(0, 100) : [];
  state.stockIntakeQueue = rows.map((row) => ({
    ...row,
    local_id: row.local_id || stockLocalId(),
    enrichment_state: row.enrichment_state === "ready" || row.enrichment_state === "needs_review"
      ? row.enrichment_state
      : "pending",
  }));
  state.stockIntakeQueue
    .filter((row) => row.enrichment_state === "pending")
    .forEach((row) => queueStockEnrichment(row.local_id));
}

function stockRowReady(row) {
  return Boolean(String(row?.title || "").trim())
    && row?.enrichment_state !== "pending";
}

function stockQueueStats() {
  const total = state.stockIntakeQueue.length;
  const pending = state.stockIntakeQueue.filter((row) => row.enrichment_state === "pending").length;
  const ready = state.stockIntakeQueue.filter(stockRowReady).length;
  const review = total - pending - ready;
  return { total, pending, ready, review };
}

function updateStockQueueButtons() {
  const stats = stockQueueStats();
  const parts = [stats.total + " scanned"];
  if (stats.ready) parts.push(stats.ready + " ready");
  if (stats.pending) parts.push(stats.pending + " identifying");
  if (stats.review) parts.push(stats.review + " need review");
  $("#stock-queue-count").textContent = parts.join(" · ");
  $("#stock-clear-batch").disabled = stats.total === 0;
  $("#stock-undo-last").disabled = stats.total === 0;
  $("#stock-create-batch").disabled = stats.ready === 0;
  $("#stock-create-batch").textContent = stats.ready
    ? "Create " + stats.ready + " ready item" + (stats.ready === 1 ? "" : "s")
    : "Create ready items";
}

function bindStockQueueInputs() {
  $$(".stock-row-input").forEach((field) => {
    field.oninput = () => {
      const index = Number(field.dataset.index);
      const key = field.dataset.field;
      if (!Number.isInteger(index) || !state.stockIntakeQueue[index] || !key) return;
      state.stockIntakeQueue[index][key] = field.value;
      if (key === "title") {
        state.stockIntakeQueue[index].enrichment_state = String(field.value || "").trim()
          ? "ready"
          : (state.stockIntakeQueue[index].enrichment_state === "pending" ? "pending" : "needs_review");
      }
      persistStockIntakeSession();
      updateStockQueueButtons();
    };
  });
  $$(".stock-row-remove").forEach((button) => {
    button.onclick = () => {
      const index = Number(button.dataset.index);
      if (!Number.isInteger(index)) return;
      state.stockIntakeQueue.splice(index, 1);
      persistStockIntakeSession();
      renderStockIntakeQueue();
      $("#stock-barcode-input")?.focus();
    };
  });
}

function stockRowStatus(row) {
  if (row.enrichment_state === "pending") {
    return '<span class="stock-row-state pending">Identifying…</span>';
  }
  if (row.enrichment_state === "needs_review") {
    return '<span class="stock-row-state review">Needs review</span>';
  }
  return '<span class="stock-row-state ready">Ready</span>';
}

function renderStockIntakeQueue() {
  const rows = state.stockIntakeQueue;
  updateStockQueueButtons();
  if (!rows.length) {
    $("#stock-intake-queue").innerHTML = '<div class="empty">Scan a barcode to start the batch.</div>';
    return;
  }
  $("#stock-intake-queue").innerHTML = '<div class="table-wrap"><table class="stock-scan-table"><thead><tr>'
    + '<th>Item</th><th>Condition</th><th>Cost</th><th>Ask</th><th>Location</th><th></th>'
    + '</tr></thead><tbody>'
    + rows.map((row, index) => {
      const bookBits = [
        row.isbn ? "ISBN " + row.isbn : row.barcode,
        row.author,
        row.publisher,
      ].filter(Boolean);
      const duplicate = Number(row.existing_copy_count || 0)
        ? '<span class="stock-copy-note">' + Number(row.existing_copy_count)
          + ' existing cop' + (Number(row.existing_copy_count) === 1 ? "y" : "ies") + '</span>'
        : "";
      const cover = row.cover_url
        ? '<img class="stock-cover" src="' + esc(row.cover_url) + '" alt="">'
        : '<div class="stock-cover placeholder"></div>';
      const titlePlaceholder = row.enrichment_state === "pending"
        ? "Identifying…"
        : "Item title required";
      return '<tr><td><div class="stock-item-cell">' + cover + '<div>'
        + '<div class="stock-item-status">' + stockRowStatus(row) + '</div>'
        + '<input class="stock-row-input stock-title-input" data-index="' + index
        + '" data-field="title" value="' + esc(row.title || "") + '" placeholder="' + titlePlaceholder + '">'
        + '<div class="sub">' + esc(bookBits.join(" · ")) + " " + duplicate + '</div></div></div></td>'
        + '<td><input class="stock-row-input stock-small-input" data-index="' + index
        + '" data-field="condition" value="' + esc(row.condition || "") + '"></td>'
        + '<td><input class="stock-row-input stock-money-input" data-index="' + index
        + '" data-field="cost" type="number" min="0" step="0.01" value="' + esc(row.cost || "") + '"></td>'
        + '<td><input class="stock-row-input stock-money-input" data-index="' + index
        + '" data-field="price" type="number" min="0" step="0.01" value="' + esc(row.price || "") + '"></td>'
        + '<td><input class="stock-row-input stock-small-input" data-index="' + index
        + '" data-field="location" value="' + esc(row.location || "") + '"></td>'
        + '<td><button class="btn stock-row-remove" data-index="' + index + '" type="button">Remove</button></td>'
        + '</tr>';
    }).join("")
    + "</tbody></table></div>";
  bindStockQueueInputs();
}

function playStockScanTone() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!state.stockAudioContext) state.stockAudioContext = new AudioContext();
    const context = state.stockAudioContext;
    if (context.state === "suspended") context.resume().catch(() => {});
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.04, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.07);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.07);
  } catch {}
}

function acknowledgeStockScan() {
  try {
    if (navigator.vibrate) navigator.vibrate(45);
  } catch {}
  playStockScanTone();
}

function fastStockBarcodeKind(raw) {
  const code = String(raw || "").trim();
  const upper = code.toUpperCase();
  if (upper.startsWith("RDLOC:")) return "location";
  const compact = upper.replace(/[\s-]+/g, "");
  if (/^\d{13}$/.test(compact) && (compact.startsWith("978") || compact.startsWith("979"))) return "isbn";
  if (/^\d{9}[\dX]$/.test(compact)) return "isbn";
  return "barcode";
}

function queueStockEnrichment(localId) {
  if (!localId || state.stockEnrichmentQueued.has(localId)) return;
  state.stockEnrichmentQueued.add(localId);
  state.stockEnrichmentQueue.push(localId);
  pumpStockEnrichment();
}

function pumpStockEnrichment() {
  while (state.stockEnrichmentActive < 2 && state.stockEnrichmentQueue.length) {
    const localId = state.stockEnrichmentQueue.shift();
    state.stockEnrichmentActive += 1;
    enrichStockRow(localId)
      .catch(() => {})
      .finally(() => {
        state.stockEnrichmentQueued.delete(localId);
        state.stockEnrichmentActive -= 1;
        pumpStockEnrichment();
      });
  }
}

async function enrichStockRow(localId) {
  const initial = state.stockIntakeQueue.find((row) => row.local_id === localId);
  if (!initial) return;
  try {
    const data = await api("/api/app/stock-intake/barcode/lookup", {
      method: "POST",
      body: JSON.stringify({ code: initial.barcode }),
    });
    const row = state.stockIntakeQueue.find((candidate) => candidate.local_id === localId);
    if (!row) return;

    const metadata = data.metadata || {};
    const titleParts = [metadata.title, metadata.subtitle].filter(Boolean);
    row.category = data.kind === "isbn" ? "book" : "general";
    row.isbn = data.isbn || null;
    if (!String(row.title || "").trim() && titleParts.length) row.title = titleParts.join(": ");
    row.author = metadata.author || row.author || null;
    row.publisher = metadata.publisher || row.publisher || null;
    row.edition = metadata.edition || row.edition || null;
    row.subtitle = metadata.subtitle || row.subtitle || null;
    row.binding = metadata.physical_format || row.binding || null;
    row.language = metadata.language || row.language || null;
    row.publish_date = metadata.publish_date || row.publish_date || null;
    row.publication_year = metadata.publication_year || row.publication_year || null;
    row.pages = metadata.number_of_pages || row.pages || null;
    row.cover_url = metadata.cover_url || row.cover_url || null;
    row.source_url = metadata.source_url || row.source_url || null;
    row.existing_copy_count = Number(data.existing_copy_count || 0);
    row.enrichment_warning = data.metadata_warning || null;
    row.enrichment_state = String(row.title || "").trim() ? "ready" : "needs_review";
  } catch (error) {
    const row = state.stockIntakeQueue.find((candidate) => candidate.local_id === localId);
    if (!row) return;
    row.enrichment_warning = error.message;
    row.enrichment_state = String(row.title || "").trim() ? "ready" : "needs_review";
  }
  persistStockIntakeSession();
  renderStockIntakeQueue();
}

function undoLastStockScan() {
  if (!state.stockIntakeQueue.length) return;
  const removed = state.stockIntakeQueue.pop();
  if (removed?.local_id) {
    state.stockEnrichmentQueued.delete(removed.local_id);
    state.stockEnrichmentQueue = state.stockEnrichmentQueue.filter((id) => id !== removed.local_id);
  }
  persistStockIntakeSession();
  renderStockIntakeQueue();
  $("#stock-scan-status").textContent = "Removed last scan.";
  $("#stock-barcode-input")?.focus();
}

function addScannedBarcode(code, format = "manual") {
  const raw = String(code || "").trim();
  if (!raw) return false;

  if (fastStockBarcodeKind(raw) === "location") {
    const location = raw.split(":", 2)[1]?.trim() || "";
    $("#stock-default-location").value = location;
    persistStockIntakeSession();
    $("#stock-scan-status").textContent = "Current location set to " + (location || "—") + ".";
    $("#stock-barcode-input").value = "";
    $("#stock-barcode-input").focus();
    acknowledgeStockScan();
    return true;
  }

  if (state.stockIntakeQueue.length >= 100) {
    $("#stock-scan-status").textContent = "This batch already has 100 items. Create ready stock or clear the batch before scanning more.";
    flash("The scan batch is full at 100 items.", true);
    return false;
  }

  const defaults = stockIntakeDefaults();
  const kind = fastStockBarcodeKind(raw);
  const row = {
    local_id: stockLocalId(),
    barcode: raw.replace(/[\s-]+/g, ""),
    barcode_format: format || "unknown",
    category: kind === "isbn" ? "book" : "general",
    isbn: kind === "isbn" ? raw.replace(/[\s-]+/g, "").toUpperCase() : null,
    title: "",
    author: null,
    publisher: null,
    edition: null,
    subtitle: null,
    binding: null,
    language: null,
    publish_date: null,
    publication_year: null,
    pages: null,
    cover_url: null,
    source_url: null,
    condition: defaults.condition,
    cost: defaults.cost,
    price: defaults.price,
    currency: defaults.currency,
    location: defaults.location,
    existing_copy_count: 0,
    enrichment_state: "pending",
  };

  state.stockIntakeQueue.push(row);
  persistStockIntakeSession();
  renderStockIntakeQueue();
  acknowledgeStockScan();
  $("#stock-scan-status").textContent = "Scanned " + row.barcode + ". Ready for the next item.";
  $("#stock-barcode-input").value = "";
  $("#stock-barcode-input").focus();
  queueStockEnrichment(row.local_id);
  return true;
}

async function decodeBarcodeImage(file) {
  if (!file) return [];
  const body = new FormData();
  body.append("image", file, file.name || "barcode.jpg");
  const result = await api("/api/app/stock-intake/barcode/decode", {
    method: "POST",
    body,
  });
  return Array.isArray(result.barcodes) ? result.barcodes : [];
}

async function captureBarcodeFrame() {
  const video = $("#stock-barcode-video");
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return [];
  const canvas = $("#stock-barcode-canvas");
  const maxWidth = 960;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
  if (!blob) return [];
  const file = new File([blob], "camera-barcode.jpg", { type: "image/jpeg" });
  return decodeBarcodeImage(file);
}

function acceptCameraBarcode(code, format) {
  const raw = String(code || "").trim();
  if (!raw) return false;
  if (state.barcodeCameraLatch === raw) return false;
  state.barcodeCameraLatch = raw;
  state.barcodeCameraClearFrames = 0;
  return addScannedBarcode(raw, format || "camera");
}

function noteCameraBarcodeMiss() {
  state.barcodeCameraClearFrames += 1;
  if (state.barcodeCameraClearFrames >= 2) {
    state.barcodeCameraLatch = null;
    state.barcodeCameraClearFrames = 0;
  }
}

async function barcodeCameraTick() {
  if (state.barcodeBusy) return;
  const video = $("#stock-barcode-video");
  if (!video || video.readyState < 2) return;
  state.barcodeBusy = true;
  try {
    if (state.barcodeDetector) {
      let found = [];
      try {
        found = await state.barcodeDetector.detect(video);
      } catch {
        state.barcodeDetector = null;
      }
      if (found.length) {
        state.barcodeMisses = 0;
        const first = found[0];
        acceptCameraBarcode(first.rawValue, first.format || "camera");
        $("#stock-camera-status").textContent = "Captured. Move to the next barcode.";
        return;
      }
      noteCameraBarcodeMiss();
      state.barcodeMisses += 1;
      if (state.barcodeMisses < 3) return;
    } else {
      state.barcodeMisses += 1;
      if (state.barcodeMisses < 2) return;
    }

    state.barcodeMisses = 0;
    const decoded = await captureBarcodeFrame();
    if (decoded.length) {
      acceptCameraBarcode(decoded[0].code, decoded[0].format || "camera");
      $("#stock-camera-status").textContent = "Captured. Move to the next barcode.";
    } else if (!state.barcodeDetector) {
      noteCameraBarcodeMiss();
    }
  } catch (error) {
    $("#stock-camera-status").textContent = error.message;
  } finally {
    state.barcodeBusy = false;
  }
}

function stopBarcodeCamera() {
  if (state.barcodeTimer) {
    window.clearInterval(state.barcodeTimer);
    state.barcodeTimer = null;
  }
  if (state.barcodeStream) {
    state.barcodeStream.getTracks().forEach((track) => track.stop());
    state.barcodeStream = null;
  }
  state.barcodeDetector = null;
  state.barcodeBusy = false;
  state.barcodeMisses = 0;
  state.barcodeCameraLatch = null;
  state.barcodeCameraClearFrames = 0;
  const video = $("#stock-barcode-video");
  if (video) video.srcObject = null;
  $("#stock-camera-box")?.classList.add("hidden");
  $("#stock-stop-camera")?.classList.add("hidden");
  $("#stock-start-camera")?.classList.remove("hidden");
}

function showStockChoices() {
  stopBarcodeCamera();
  $("#stock-intake-choices").classList.remove("hidden");
  $("#stock-scan-workspace").classList.add("hidden");
}

function showStockScanner() {
  persistStockIntakeMode("scan");
  restoreStockIntakeSession();
  $("#stock-intake-choices").classList.add("hidden");
  $("#stock-scan-workspace").classList.remove("hidden");
  renderStockIntakeQueue();
  window.setTimeout(() => $("#stock-barcode-input")?.focus(), 20);
}

function openStockIntake(mode = null) {
  $("#bulk-form")?.classList.add("hidden");
  $("#quick-listing-form")?.classList.add("hidden");
  $("#item-form")?.classList.add("hidden");
  $("#stock-intake-panel").classList.remove("hidden");
  const preferred = mode || (lastStockIntakeMode() === "scan" ? "scan" : "choices");
  if (preferred === "scan") showStockScanner();
  else showStockChoices();
  $("#stock-intake-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeStockIntake() {
  stopBarcodeCamera();
  persistStockIntakeSession();
  $("#stock-intake-panel").classList.add("hidden");
}

async function startBarcodeCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    $("#stock-camera-status").textContent = "This browser cannot open a camera. Use Scan photo instead.";
    $("#stock-camera-box").classList.remove("hidden");
    return;
  }
  stopBarcodeCamera();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    state.barcodeStream = stream;
    const video = $("#stock-barcode-video");
    video.srcObject = stream;
    await video.play();

    const Detector = window.BarcodeDetector;
    if (Detector) {
      try {
        const supported = typeof Detector.getSupportedFormats === "function"
          ? await Detector.getSupportedFormats()
          : [];
        const desired = [
          "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code",
        ].filter((format) => !supported.length || supported.includes(format));
        state.barcodeDetector = desired.length
          ? new Detector({ formats: desired })
          : new Detector();
      } catch {
        state.barcodeDetector = null;
      }
    }
    $("#stock-camera-box").classList.remove("hidden");
    $("#stock-start-camera").classList.add("hidden");
    $("#stock-stop-camera").classList.remove("hidden");
    $("#stock-camera-status").textContent = state.barcodeDetector
      ? "Camera ready. Scan continuously."
      : "Camera ready. Server decode fallback is active.";
    state.barcodeTimer = window.setInterval(barcodeCameraTick, 400);
  } catch (error) {
    $("#stock-camera-box").classList.remove("hidden");
    $("#stock-camera-status").textContent = "Could not open the camera: " + error.message;
  }
}

async function createScannedStockBatch() {
  const readyRows = state.stockIntakeQueue.filter(stockRowReady);
  if (!readyRows.length) {
    flash("No ready items yet. Keep scanning or review unidentified rows.", true);
    return;
  }
  const button = $("#stock-create-batch");
  button.disabled = true;
  const createdIds = new Set(readyRows.map((row) => row.local_id));
  const items = readyRows.map((row) => ({
    barcode: row.barcode || null,
    barcode_format: row.barcode_format || null,
    title: String(row.title || "").trim(),
    category: row.category || "general",
    condition: String(row.condition || "").trim() || null,
    cost_cents: String(row.cost || "").trim() === ""
      ? null
      : Math.round(Number(row.cost) * 100),
    price_cents: String(row.price || "").trim() === ""
      ? null
      : Math.round(Number(row.price) * 100),
    currency: String(row.currency || "EUR").trim().toUpperCase(),
    location: String(row.location || "").trim() || null,
    author: row.author || null,
    isbn: row.isbn || null,
    publisher: row.publisher || null,
    edition: row.edition || null,
    subtitle: row.subtitle || null,
    binding: row.binding || null,
    language: row.language || null,
    publish_date: row.publish_date || null,
    publication_year: row.publication_year || null,
    pages: row.pages || null,
    cover_url: row.cover_url || null,
    source_url: row.source_url || null,
  }));
  try {
    const result = await api("/api/app/stock-intake/items", {
      method: "POST",
      body: JSON.stringify({ items }),
    });
    const count = Number(result.count || 0);
    state.stockIntakeQueue = state.stockIntakeQueue.filter((row) => !createdIds.has(row.local_id));
    persistStockIntakeSession();
    renderStockIntakeQueue();
    await inventory();
    flash(
      "Created " + count + " stock item" + (count === 1 ? "." : "s.")
      + (state.stockIntakeQueue.length ? " Unresolved scans remain in the batch." : "")
    );
    $("#stock-barcode-input")?.focus();
  } catch (error) {
    flash(error.message, true);
    updateStockQueueButtons();
  }
}

function clearQuickPhotoUrls() {
  state.quickPhotoUrls.forEach((url) => URL.revokeObjectURL(url));
  state.quickPhotoUrls = [];
}

function renderQuickPhotos() {
  clearQuickPhotoUrls();
  const files = Array.from($("#quick-photos").files || []);
  $("#quick-photo-preview").innerHTML = files.map((file) => {
    const url = URL.createObjectURL(file);
    state.quickPhotoUrls.push(url);
    return '<figure><img src="' + esc(url) + '" alt=""><figcaption>'
      + esc(file.name) + "</figcaption></figure>";
  }).join("");
}

function quickType() {
  return String($("#quick-item-type").value || "").trim().toLowerCase();
}

function captureQuickRequiredValues() {
  $$("#quick-required input, #quick-required textarea").forEach((field) => {
    const targetName = field.dataset.target || field.name;
    state.quickRequiredValues[targetName] = field.value;
    const main = $("#quick-listing-form").elements.namedItem(targetName);
    if (main && main !== field && "value" in main) main.value = field.value;
  });
}

function quickRequirements() {
  const form = $("#quick-listing-form");
  const category = $("#quick-category").value;
  const itemType = quickType();
  const result = [];

  if (category === "book" && !String(form.elements.namedItem("isbn")?.value || "").trim()) {
    result.push(["required_isbn", "ISBN", "text", "Required for the book listing", "isbn"]);
  }
  if (category === "clothing") {
    const shoeTypes = new Set(["shoes", "boots", "trainers", "sneakers"]);
    if (shoeTypes.has(itemType) && !String(form.elements.namedItem("size")?.value || "").trim()) {
      result.push(["required_size", "Size", "text", "Enter the marked size", "size"]);
    }
    if (new Set(["jeans", "trousers", "pants", "shorts"]).has(itemType)) {
      result.push(["waist_cm", "Waist (cm)", "number", "Measure flat/according to your normal workflow"]);
      result.push(["inside_leg_cm", "Inside leg (cm)", "number", "Crotch seam to hem"]);
    } else if (new Set([
      "shirt", "blouse", "top", "t-shirt", "tee", "sweater", "jumper",
      "jacket", "coat", "dress",
    ]).has(itemType)) {
      result.push(["pit_to_pit_cm", "Pit to pit (cm)", "number", "Flat across the chest"]);
      result.push(["length_cm", "Length (cm)", "number", "Top shoulder to hem"]);
    } else if (!shoeTypes.has(itemType)) {
      result.push(["measurements", "Measurements", "text", "Only the useful measurements for this item"]);
    }
  }
  result.push(["price", "Asking price", "number", "Required before creating master stock"]);
  return result;
}

function updateQuickCategoryFields() {
  const category = $("#quick-category").value;
  $$(".quick-clothing-field").forEach((field) => {
    field.classList.toggle("hidden", !["clothing", "bag"].includes(category));
  });
  $$(".quick-book-field").forEach((field) => {
    field.classList.toggle("hidden", category !== "book");
  });
}

function renderQuickRequired() {
  captureQuickRequiredValues();
  updateQuickCategoryFields();
  const form = $("#quick-listing-form");
  const existing = (name) => {
    const main = form.elements.namedItem(name);
    if (main && String(main.value || "").trim()) return main.value;
    return state.quickRequiredValues[name] || "";
  };
  $("#quick-required").innerHTML = quickRequirements().map(([name, label, type, help, target]) => {
    const step = type === "number" ? ' step="0.01" min="0"' : "";
    const targetName = target || name;
    return '<label>' + esc(label)
      + '<input name="' + esc(name) + '" data-target="' + esc(targetName)
      + '" type="' + esc(type) + '"' + step
      + ' value="' + esc(existing(targetName)) + '"><span class="field-help">'
      + esc(help) + "</span></label>";
  }).join("");
  $$("#quick-required input").forEach((field) => {
    field.oninput = () => {
      const targetName = field.dataset.target || field.name;
      state.quickRequiredValues[targetName] = field.value;
      const main = form.elements.namedItem(targetName);
      if (main && main !== field && "value" in main) main.value = field.value;
    };
  });
}

async function enrichQuickBookFromIsbn() {
  const form = $("#quick-listing-form");
  const isbnField = form.elements.namedItem("isbn");
  const isbn = String(isbnField?.value || "").trim();
  if (!isbn) return;
  try {
    const data = await api("/api/app/stock-intake/barcode/lookup", {
      method: "POST",
      body: JSON.stringify({ code: isbn }),
    });
    if (data.kind !== "isbn" || !data.metadata) return;
    const metadata = data.metadata || {};
    const fillBlank = (name, value) => {
      const field = form.elements.namedItem(name);
      if (!field || value == null || String(value).trim() === "") return;
      if (!String(field.value || "").trim()) field.value = value;
    };
    fillBlank("quick_category", "book");
    fillBlank("barcode", data.isbn || isbn);
    fillBlank("author", metadata.author);
    fillBlank("subtitle", metadata.subtitle);
    fillBlank("publisher", metadata.publisher);
    fillBlank("edition", metadata.edition);
    fillBlank("binding", metadata.physical_format);
    fillBlank("publish_date", metadata.publish_date);
    fillBlank("publication_year", metadata.publication_year);
    fillBlank("pages", metadata.number_of_pages);
    const title = [metadata.title, metadata.subtitle].filter(Boolean).join(": ");
    fillBlank("title", title);
    if (data.metadata_warning) {
      $("#quick-confidence").textContent = data.metadata_warning;
    }
    renderQuickRequired();
  } catch (_error) {
    // ISBN enrichment is opportunistic; the detected/entered ISBN remains
    // available even when the metadata provider cannot be reached.
  }
}

async function applyQuickAnalysis(data) {
  const result = data.analysis || {};
  const form = $("#quick-listing-form");
  const mapping = {
    category: "quick_category",
    item_type: "item_type",
    brand: "brand",
    size: "size",
    colour: "colour",
    material: "material",
    condition: "condition",
    barcode: "barcode",
    author: "author",
    isbn: "isbn",
    subtitle: "subtitle",
    publisher: "publisher",
    edition: "edition",
    binding: "binding",
    language: "language",
    publish_date: "publish_date",
    publication_year: "publication_year",
    pages: "pages",
    suggested_title: "title",
    suggested_description: "description",
  };
  Object.entries(mapping).forEach(([source, target]) => {
    if (result[source]) setFormValue(form, target, result[source]);
  });
  if (result.isbn) await enrichQuickBookFromIsbn();
  state.quickAnalysisUsed = true;
  state.quickRequiredValues = {};
  const notes = result.confidence_notes || [];
  $("#quick-confidence").innerHTML = notes.length
    ? "<strong>Check:</strong> " + notes.map(esc).join(" · ")
    : "Photo analysis returned no uncertainty notes.";
  renderQuickRequired();
}

async function openQuickListing() {
  const form = $("#quick-listing-form");
  form.reset();
  setFormValue(form, "currency", "EUR");
  setFormValue(form, "quick_category", $("#quick-category-hint").value || "general");
  state.quickAnalysisUsed = false;
  state.quickRequiredValues = {};
  clearQuickPhotoUrls();
  $("#quick-photo-preview").innerHTML = "";
  $("#quick-confidence").textContent = "";
  $("#quick-listing-result").classList.add("hidden");
  form.classList.remove("hidden");
  try {
    state.quickAssistant = await api("/api/app/listing-assistant/status");
    const configured = Boolean(state.quickAssistant.configured);
    $("#quick-analyze").disabled = !configured;
    $("#quick-ai-status").textContent = configured
      ? "Photo analysis available · photos are not stored"
      : "Photo analysis is not configured · manual quick listing still works";
  } catch (error) {
    state.quickAssistant = null;
    $("#quick-analyze").disabled = true;
    $("#quick-ai-status").textContent = error.message;
  }
  renderQuickRequired();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeQuickListing() {
  $("#quick-listing-form").classList.add("hidden");
  clearQuickPhotoUrls();
}

$("#add-stock").onclick = () => openStockIntake();
$("#close-stock-intake").onclick = closeStockIntake;
$("#stock-choice-scan").onclick = showStockScanner;
$("#stock-back-choices").onclick = showStockChoices;
$("#stock-choice-photo").onclick = () => {
  persistStockIntakeMode("photo");
  closeStockIntake();
  openQuickListing();
};
$("#stock-choice-import").onclick = async () => {
  persistStockIntakeMode("import");
  closeStockIntake();
  await selectView("imports");
  activateWorkspaceTab("imports", "import");
};
$("#stock-choice-connect").onclick = async () => {
  persistStockIntakeMode("connect");
  closeStockIntake();
  await selectView("connections");
};
$("#stock-choice-manual").onclick = () => {
  persistStockIntakeMode("manual");
  closeStockIntake();
  openItemForm(null);
};
$("#stock-barcode-submit").onclick = () => addScannedBarcode($("#stock-barcode-input").value);
$("#stock-barcode-input").onkeydown = (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    undoLastStockScan();
    return;
  }
  if (event.key !== "Enter") return;
  event.preventDefault();
  addScannedBarcode(event.currentTarget.value);
};
$("#stock-start-camera").onclick = startBarcodeCamera;
$("#stock-stop-camera").onclick = stopBarcodeCamera;
$("#stock-barcode-image").onchange = async (event) => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  $("#stock-scan-status").textContent = "Reading barcode photo…";
  try {
    const decoded = await decodeBarcodeImage(file);
    if (!decoded.length) {
      $("#stock-scan-status").textContent = "No barcode found in that photo.";
      return;
    }
    for (const row of decoded) {
      addScannedBarcode(row.code, row.format || "photo");
    }
  } catch (error) {
    $("#stock-scan-status").textContent = error.message;
    flash(error.message, true);
  } finally {
    event.currentTarget.value = "";
  }
};
$("#stock-undo-last").onclick = undoLastStockScan;
$("#stock-clear-batch").onclick = () => {
  if (state.stockIntakeQueue.length && !window.confirm("Clear the scanned batch?")) return;
  state.stockIntakeQueue = [];
  state.stockEnrichmentQueue = [];
  state.stockEnrichmentQueued.clear();
  persistStockIntakeSession();
  renderStockIntakeQueue();
  $("#stock-barcode-input").focus();
};
["stock-default-location", "stock-default-condition", "stock-default-cost", "stock-default-price", "stock-default-currency"]
  .forEach((id) => {
    $("#" + id).oninput = persistStockIntakeSession;
  });
$("#stock-create-batch").onclick = createScannedStockBatch;

$("#cancel-quick-listing").onclick = closeQuickListing;
$("#quick-photos").onchange = renderQuickPhotos;
$("#quick-category").onchange = renderQuickRequired;
$("#quick-category-hint").onchange = () => {
  const hint = $("#quick-category-hint").value;
  if (hint) $("#quick-category").value = hint;
  renderQuickRequired();
};
$("#quick-item-type").oninput = renderQuickRequired;

const quickIsbnField = $("#quick-listing-form").elements.namedItem("isbn");
if (quickIsbnField) {
  quickIsbnField.onchange = () => enrichQuickBookFromIsbn();
}

$("#quick-analyze").onclick = async () => {
  const files = Array.from($("#quick-photos").files || []);
  if (!files.length) return flash("Choose at least one photo.", true);
  const button = $("#quick-analyze");
  button.disabled = true;
  $("#quick-ai-status").textContent = "Analyzing selected photos…";
  const body = new FormData();
  files.forEach((file) => body.append("photos", file));
  body.append("hints_json", JSON.stringify({
    category: $("#quick-category-hint").value || "",
  }));
  try {
    const result = await api("/api/app/listing-assistant/analyze", {
      method: "POST",
      body,
    });
    await applyQuickAnalysis(result);
    $("#quick-ai-status").textContent = "Analysis applied · review every detected field";
  } catch (error) {
    $("#quick-ai-status").textContent = error.message;
    flash(error.message, true);
  } finally {
    button.disabled = !state.quickAssistant?.configured;
  }
};

$("#quick-listing-form").onsubmit = async (event) => {
  event.preventDefault();
  captureQuickRequiredValues();
  const form = event.currentTarget;
  const raw = Object.fromEntries(new FormData(form));
  const price = Number(raw.price || 0);
  if (!(price > 0)) return flash("Enter an asking price.", true);

  const payload = {
    sku: String(raw.sku || "").trim() || null,
    title: String(raw.title || "").trim(),
    description: String(raw.description || "").trim(),
    category: String(raw.quick_category || "general"),
    item_type: String(raw.item_type || "").trim() || null,
    brand: String(raw.brand || "").trim() || null,
    size: String(raw.size || "").trim() || null,
    colour: String(raw.colour || "").trim() || null,
    material: String(raw.material || "").trim() || null,
    condition: String(raw.condition || "").trim() || null,
    barcode: String(raw.barcode || "").trim() || null,
    author: String(raw.author || "").trim() || null,
    isbn: String(raw.isbn || "").trim() || null,
    subtitle: String(raw.subtitle || "").trim() || null,
    publisher: String(raw.publisher || "").trim() || null,
    edition: String(raw.edition || "").trim() || null,
    binding: String(raw.binding || "").trim() || null,
    language: String(raw.language || "").trim() || null,
    publish_date: String(raw.publish_date || "").trim() || null,
    publication_year: raw.publication_year ? Number(raw.publication_year) : null,
    pages: raw.pages ? Number(raw.pages) : null,
    measurements: String(raw.measurements || "").trim() || null,
    waist_cm: String(raw.waist_cm || "").trim() || null,
    inside_leg_cm: String(raw.inside_leg_cm || "").trim() || null,
    pit_to_pit_cm: String(raw.pit_to_pit_cm || "").trim() || null,
    length_cm: String(raw.length_cm || "").trim() || null,
    price_cents: Math.round(price * 100),
    cost_cents: raw.cost ? Math.round(Number(raw.cost) * 100) : null,
    currency: String(raw.currency || "EUR").trim().toUpperCase(),
    location: String(raw.location || "").trim() || null,
    notes: String(raw.notes || "").trim() || null,
    photo_count: Array.from($("#quick-photos").files || []).length,
    analysis_used: state.quickAnalysisUsed,
  };
  if (!payload.title) return flash("Review or enter a title.", true);

  const button = $("#quick-create");
  button.disabled = true;
  try {
    const result = await api("/api/app/listing-assistant/create", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const listing = result.listing_package;
    $("#quick-result-sku").value = listing.sku || "";
    $("#quick-result-price").value = money(listing.price_cents, listing.currency);
    $("#quick-result-title").value = listing.title || "";
    $("#quick-result-description").value = listing.description || "";
    closeQuickListing();
    $("#quick-listing-result").classList.remove("hidden");
    $("#quick-listing-result").scrollIntoView({ behavior: "smooth", block: "start" });
    await inventory();
    flash("Master item created. Listing package is ready for manual upload.");
  } catch (error) {
    flash(error.message, true);
  } finally {
    button.disabled = false;
  }
};

async function copyQuickField(selector, label) {
  const value = $(selector).value || "";
  try {
    await navigator.clipboard.writeText(value);
    flash(label + " copied.");
  } catch {
    flash("Could not copy automatically. Select the text and copy it manually.", true);
  }
}

$("#copy-quick-title").onclick = () => copyQuickField("#quick-result-title", "Title");
$("#copy-quick-description").onclick = () => copyQuickField("#quick-result-description", "Description");
$("#close-quick-result").onclick = () => $("#quick-listing-result").classList.add("hidden");
$("#quick-open-inventory").onclick = () => {
  $("#quick-listing-result").classList.add("hidden");
  $("#inventory-table").scrollIntoView({ behavior: "smooth", block: "start" });
};

$("#cancel-item").onclick = closeItemForm;

function categoryFields() {
  const category = $("#item-category").value;
  $("#book-fields").classList.toggle("hidden", category !== "book");
  $("#clothing-fields").classList.toggle("hidden", !["clothing", "bag"].includes(category));
  $("#bag-fields")?.classList.toggle("hidden", category !== "bag");
}

$("#item-category").onchange = categoryFields;

function closeItemForm() {
  state.editItemId = null;
  $("#item-form").classList.add("hidden");
}

function setFormValue(form, name, value) {
  const field = form.elements.namedItem(name);
  if (field) field.value = value == null ? "" : value;
}

function openItemForm(item) {
  const form = $("#item-form");
  form.reset();
  state.editItemId = item?.id || null;
  $("#item-form-title").textContent = item ? "Edit item" : "Add item";
  $("#save-item").textContent = item ? "Save changes" : "Add item";
  const skuField = form.elements.namedItem("sku");
  skuField.disabled = Boolean(item);
  $("#item-form-channels").innerHTML = item?.listings?.length
    ? item.listings.map((listing) =>
      '<span class="pill ' + esc(listing.channel) + '">' + esc(listing.channel) + "</span>"
    ).join(" ")
    : "";

  if (item) {
    setFormValue(form, "sku", item.sku);
    setFormValue(form, "title", item.title);
    setFormValue(form, "category", item.category);
    setFormValue(form, "quantity", item.quantity);
    setFormValue(form, "condition", item.condition);
    setFormValue(form, "location", item.location);
    setFormValue(form, "cost", item.recorded_cost_cents == null ? "" : (Number(item.recorded_cost_cents) / 100).toFixed(2));
    setFormValue(form, "price", item.attributes?.default_price_cents == null ? "" : (Number(item.attributes.default_price_cents) / 100).toFixed(2));
    setFormValue(form, "currency", item.currency || "EUR");
    setFormValue(form, "notes", item.notes);
    setFormValue(form, "description", item.attributes?.description);
    [
      "barcode", "author", "isbn", "subtitle", "publisher", "edition",
      "binding", "language", "publish_date", "publication_year", "pages",
      "brand", "size", "colour", "material", "measurements", "model", "hardware", "serial_number", "authenticity_status",
    ].forEach((key) => setFormValue(form, key, key === "colour"
      ? item.attributes?.colour || item.attributes?.color : item.attributes?.[key]));
  } else {
    setFormValue(form, "quantity", 1);
    setFormValue(form, "currency", "EUR");
  }
  categoryFields();
  form.classList.remove("hidden");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

$("#item-form").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const raw = Object.fromEntries(new FormData(form));
  const existing = state.inventoryItems.find((item) => item.id === state.editItemId);
  const attributes = Object.assign({}, existing?.attributes || {});
  if (existing?.recorded_cost_cents == null && ["default_listing","default_book"].includes(attributes.cost_source))
    delete attributes.cost_source;
  const attributeKeys = [
    "description", "barcode", "author", "isbn", "subtitle", "publisher", "edition",
    "binding", "language", "publish_date", "publication_year", "pages",
    "brand", "size", "colour", "material", "measurements", "model", "hardware", "serial_number", "authenticity_status",
  ];
  attributeKeys.forEach((key) => {
    if (raw[key]) attributes[key] = raw[key];
    else delete attributes[key];
    delete raw[key];
  });
  if (raw.price) attributes.default_price_cents = Math.round(Number(raw.price) * 100);
  else delete attributes.default_price_cents;
  delete raw.price;

  raw.attributes = attributes;
  raw.quantity = Number(raw.quantity || 0);
  raw.cost_cents = raw.cost ? Math.round(Number(raw.cost) * 100) : null;
  if (raw.cost_cents != null) attributes.cost_source = "manual_item";
  else if (attributes.cost_source === "manual_item") delete attributes.cost_source;
  delete raw.cost;
  raw.currency = String(raw.currency || "EUR").toUpperCase();

  try {
    if (state.editItemId) {
      delete raw.sku;
      await api("/api/app/inventory/" + state.editItemId, {
        method: "PATCH",
        body: JSON.stringify(raw),
      });
      flash("Item updated.");
    } else {
      await api("/api/app/inventory", {
        method: "POST",
        body: JSON.stringify(raw),
      });
      flash("Item added.");
    }
    closeItemForm();
    await inventory();
  } catch (error) {
    flash(error.message, true);
  }
};

function reconciliationItemLabel(item) {
  const channels = (item.channels || []).join(", ") || "master only";
  return item.sku + " · " + item.title + " · " + channels;
}

function renderReconciliation(data, crossData) {
  const suggestions = data.suggestions || [];
  state.crossChannelActions = crossData.actions || [];
  state.unlinkedSales = crossData.unlinked_sales || [];
  state.reconciliation = suggestions;
  $("#reconcile-summary").textContent = suggestions.length
    ? suggestions.length + " suggestion" + (suggestions.length === 1 ? "" : "s")
      + " · " + (data.high_confidence || 0) + " high confidence"
    : "No candidate matches";

  $("#reconcile-suggestions").innerHTML = suggestions.length
    ? '<table><thead><tr><th></th><th>Candidate A</th><th>Candidate B</th><th>Evidence</th><th>Confidence</th><th>Keep as master</th></tr></thead><tbody>'
      + suggestions.map((row) => {
        const a = row.item_a;
        const b = row.item_b;
        const optionA = '<option value="' + esc(a.id) + '"'
          + (row.recommended_target_id === a.id ? " selected" : "") + ">"
          + esc(a.sku + " · " + a.title) + "</option>";
        const optionB = '<option value="' + esc(b.id) + '"'
          + (row.recommended_target_id === b.id ? " selected" : "") + ">"
          + esc(b.sku + " · " + b.title) + "</option>";
        const itemCell = (item) =>
          '<div class="title">' + esc(item.title) + '</div><div class="sub">'
          + esc(item.sku) + " · "
          + esc((item.channels || []).join(", ") || "master only")
          + (item.synthetic_sku ? " · generated SKU" : "") + "</div>";
        return '<tr data-reconcile-id="' + esc(row.id) + '">'
          + '<td><input type="checkbox" class="reconcile-check" data-id="' + esc(row.id) + '"></td>'
          + "<td>" + itemCell(a) + "</td>"
          + "<td>" + itemCell(b) + "</td>"
          + "<td>" + row.reasons.map(esc).join("<br>") + "</td>"
          + '<td><span class="confidence ' + esc(row.confidence) + '">' + esc(row.confidence) + "</span></td>"
          + '<td><select class="reconcile-target" data-id="' + esc(row.id) + '">' + optionA + optionB + "</select></td>"
          + "</tr>";
      }).join("")
      + "</tbody></table>"
    : '<div class="empty">No safe cross-channel matches found. You can still reconcile a listing manually below.</div>';

  $("#reconcile-listing").innerHTML = state.listings.length
    ? state.listings.map((listing) =>
      '<option value="' + esc(listing.id) + '">' + esc(
        listing.channel + " · " + listing.title + " · " + (listing.external_sku || listing.external_id)
      ) + "</option>"
    ).join("")
    : '<option value="">No listings</option>';

  $("#reconcile-item").innerHTML = state.inventoryItems.length
    ? state.inventoryItems.map((item) =>
      '<option value="' + esc(item.id) + '">' + esc(
        item.sku + " · " + item.title + " · "
        + ((item.listings || []).map((row) => row.channel).join(", ") || "master only")
      ) + "</option>"
    ).join("")
    : '<option value="">No inventory</option>';

  const historicalUnmatched = Number(crossData.historical_unmatched_sell_count || 0);
  $("#unlinked-sale-count").textContent = state.unlinkedSales.length
    ? state.unlinkedSales.length + " ambiguous"
      + (historicalUnmatched ? " · " + historicalUnmatched + " historical unmatched" : "")
    : (historicalUnmatched
      ? "No ambiguous · " + historicalUnmatched + " historical without retained stock"
      : "None");
  $("#reconcile-sale").innerHTML = state.unlinkedSales.length
    ? state.unlinkedSales.map((sale) =>
      '<option value="' + esc(sale.id) + '">' + esc(
        sale.channel + " · " + (sale.title || sale.external_order_id) + " · " + dateOnly(sale.occurred_at)
      ) + "</option>"
    ).join("")
    : '<option value="">No ambiguous sold orders</option>';

  const renderSaleCandidates = () => {
    const selectedSale = state.unlinkedSales.find((sale) => sale.id === $("#reconcile-sale").value);
    const candidateIds = new Set(selectedSale?.candidate_item_ids || []);
    const candidates = candidateIds.size
      ? state.inventoryItems.filter((item) => candidateIds.has(item.id))
      : [];
    $("#reconcile-sale-item").innerHTML = candidates.length
      ? candidates.map((item) =>
        '<option value="' + esc(item.id) + '">' + esc(item.sku + " · " + item.title) + "</option>"
      ).join("")
      : '<option value="">No candidate stock items</option>';
  };
  renderSaleCandidates();
  $("#reconcile-sale").onchange = renderSaleCandidates;

  $("#cross-channel-log").innerHTML = state.crossChannelActions.length
    ? '<table><thead><tr><th>Item</th><th>Triggered by</th><th>Target</th><th>Status</th><th>Attempts</th><th></th></tr></thead><tbody>'
      + state.crossChannelActions.map((row) =>
        '<tr><td><div class="title">' + esc(row.item?.title || row.listing?.title || "Sold item")
        + '</div><div class="sub">' + esc(row.item?.sku || "") + '</div></td>'
        + '<td>' + esc(row.sale?.channel || "") + '<div class="sub">' + esc(row.sale?.external_order_id || "") + '</div></td>'
        + '<td><span class="pill ' + esc(row.channel) + '">' + esc(row.channel) + '</span><div class="sub">' + esc(row.listing?.title || "") + '</div></td>'
        + '<td>' + esc(row.status)
        + (row.needs_reopen ? '<div class="sub error">Manual reopening required: stock is available again.</div>' : "")
        + (row.last_error ? '<div class="sub error">' + esc(row.last_error) + '</div>' : "") + '</td>'
        + '<td>' + esc(row.attempts) + '</td><td class="row-actions">' + crossChannelActionControls(row) + '</td></tr>'
      ).join("")
      + "</tbody></table>"
    : '<div class="empty">No cross-channel sold-stock actions yet.</div>';
  bindCrossChannelButtons(reconcile);
}

async function reconcile() {
  const [data, inventoryData, listingData, crossData] = await Promise.all([
    api("/api/app/reconciliation"),
    api("/api/app/inventory"),
    api("/api/app/listings?recover_ages=false"),
    api("/api/app/cross-channel-actions"),
  ]);
  state.inventoryItems = inventoryData.items || [];
  state.listings = (listingData.listings || []).filter(row => row.channel !== "biblio");
  renderReconciliation(data, crossData);
}

$("#reconcile-refresh").onclick = () => reconcile().catch((error) => flash(error.message, true));

$("#reconcile-select-high").onclick = () => {
  const high = new Set(
    state.reconciliation.filter((row) => row.confidence === "high").map((row) => row.id),
  );
  $$(".reconcile-check").forEach((box) => { box.checked = high.has(box.dataset.id); });
};

$("#reconcile-apply").onclick = async () => {
  const selected = $$(".reconcile-check").filter((box) => box.checked);
  if (!selected.length) return flash("Select at least one reconciliation.", true);

  const merges = selected.map((box) => {
    const suggestion = state.reconciliation.find((row) => row.id === box.dataset.id);
    const target = $('.reconcile-target[data-id="' + box.dataset.id + '"]').value;
    const source = suggestion.item_a.id === target ? suggestion.item_b.id : suggestion.item_a.id;
    return { target_item_id: target, source_item_id: source };
  });

  try {
    const result = await api("/api/app/reconciliation/apply", {
      method: "POST",
      body: JSON.stringify({ merges }),
    });
    flash("Merged " + result.count + " stock record" + (result.count === 1 ? "." : "s."));
    await reconcile();
  } catch (error) {
    flash(error.message, true);
  }
};

$("#reconcile-sale-link").onclick = async () => {
  const saleId = $("#reconcile-sale").value;
  const itemId = $("#reconcile-sale-item").value;
  if (!saleId || !itemId) return flash("Choose a sold order and master item.", true);
  try {
    const result = await api("/api/app/sales/" + saleId + "/link", {
      method: "POST",
      body: JSON.stringify({ inventory_item_id: itemId }),
    });
    flash(
      "Sale linked. " + result.actions_created + " cross-channel close action"
      + (result.actions_created === 1 ? " created." : "s created.")
    );
    await reconcile();
  } catch (error) {
    flash(error.message, true);
  }
};

$("#reconcile-manual").onclick = async () => {
  const listingId = $("#reconcile-listing").value;
  const targetItemId = $("#reconcile-item").value;
  if (!listingId || !targetItemId) return flash("Choose a listing and master item.", true);

  const listing = state.listings.find((row) => row.id === listingId);
  if (!listing) return flash("Listing is no longer available.", true);
  if (listing.inventory_item_id === targetItemId) {
    return flash("That listing is already linked to this master item.", true);
  }

  try {
    if (listing.inventory_item_id) {
      await api("/api/app/reconciliation/apply", {
        method: "POST",
        body: JSON.stringify({
          merges: [{
            target_item_id: targetItemId,
            source_item_id: listing.inventory_item_id,
          }],
        }),
      });
    } else {
      await api("/api/app/inventory/" + targetItemId + "/link", {
        method: "POST",
        body: JSON.stringify({ listing_id: listingId }),
      });
    }
    flash("Listing linked to master inventory.");
    await reconcile();
  } catch (error) {
    flash(error.message, true);
  }
};

function dateOnly(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const formatter = dateOnly.formatter ??= new Intl.DateTimeFormat(undefined, {
    year:"2-digit",month:"2-digit",day:"2-digit",
  });
  return formatter.format(date);
}

function ageDays(value) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return null;
  return Math.max(0, Math.floor((Date.now() - timestamp) / 86400000));
}

function age(value) {
  const days = ageDays(value);
  if (days == null) return "—";
  return days + " day" + (days === 1 ? "" : "s");
}

function timeValue(value) {
  const number = new Date(value || 0).getTime();
  return Number.isNaN(number) ? 0 : number;
}

function median(values) {
  const numbers = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!numbers.length) return null;
  const middle = Math.floor(numbers.length / 2);
  return numbers.length % 2
    ? numbers[middle]
    : Math.round((numbers[middle - 1] + numbers[middle]) / 2);
}

function listingFingerprint(title) {
  return String(title || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function duplicateInfo(rows) {
  const groups = new Map();
  for (const row of rows) {
    const fingerprint = listingFingerprint(row.title);
    if (!fingerprint) continue;
    const key = row.channel + "::" + fingerprint;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const duplicateGroups = Array.from(groups.values()).filter((group) => group.length > 1);
  const counts = new Map();
  for (const group of duplicateGroups) {
    for (const row of group) counts.set(row._index, group.length);
  }
  return { duplicateGroups, counts };
}

function listingDisplayDate(row) {
  const source = String(row?.listed_at_source || "").toLowerCase();
  if (["first_seen", "first_seen_at", "first-seen", "first observed"].includes(source)) return null;
  return row?.listed_at || null;
}

function listingAgeSeconds(row) {
  const exact = timeValue(listingDisplayDate(row));
  if (exact > 0) return Math.max(0, Math.floor((Date.now() - exact) / 1000));
  if (
    row?.channel === "vinted"
    && !String(row?.listed_age_source || "").startsWith("vinted_page")
  ) return null;
  if (row?.listed_age_seconds == null || row.listed_age_seconds === "") return null;
  const relative = Number(row.listed_age_seconds);
  const observed = Date.parse(row.age_calculated_at || "");
  const elapsed = Number.isFinite(observed) ? Math.max(0, Math.floor((Date.now() - observed) / 1000)) : 0;
  return Number.isFinite(relative) && relative >= 0 ? relative + elapsed : null;
}

function listingAgeLabel(row) {
  const seconds = listingAgeSeconds(row);
  if (seconds == null) return "—";
  // The original Uploaded wording is evidence, not a live age label.
  const approximate = !listingDisplayDate(row) && row.listed_age_seconds != null;
  if (seconds < 3600) {
    const minutes = Math.max(0, Math.floor(seconds / 60));
    return (approximate ? "≈ " : "") + (minutes < 1 ? "<1 min" : minutes + " min");
  }
  if (seconds < 86400) {
    const hours = Math.max(1, Math.floor(seconds / 3600));
    return (approximate ? "≈ " : "") + hours + " h";
  }
  const days = Math.max(0, Math.floor(seconds / 86400));
  return (approximate ? "≈ " : "") + days + " day" + (days === 1 ? "" : "s");
}

function listingShownDate(row) {
  const date = listingDisplayDate(row);
  if (date) return { text: dateOnly(date), approximate: false };
  const seconds = listingAgeSeconds(row);
  if (seconds == null) return { text: "—", approximate: false };
  return {
    text: "≈ " + dateOnly(new Date(Date.now() - seconds * 1000).toISOString()),
    approximate: true,
  };
}

function listingComparator(sort) {
  const number = (value, fallback = -1) => {
    const parsed = value == null || value === "" ? NaN : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  if (sort === "oldest") {
    return (a, b) => {
      const aa = listingAgeSeconds(a);
      const ba = listingAgeSeconds(b);
      if (aa != null && ba != null) return ba - aa;
      if (aa != null) return -1;
      if (ba != null) return 1;
      return b._index - a._index;
    };
  }
  if (sort === "price-asc") return (a, b) => number(a.price_cents, Infinity) - number(b.price_cents, Infinity);
  if (sort === "price-desc") return (a, b) => number(b.price_cents, -1) - number(a.price_cents, -1);
  if (sort === "likes-desc") return (a, b) => number(b.favourites, 0) - number(a.favourites, 0) || a._index - b._index;
  if (sort === "views-desc") return (a, b) => number(b.views, 0) - number(a.views, 0) || a._index - b._index;
  if (sort === "title-asc") {
    return (a, b) => String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" });
  }
  return (a, b) => {
    const aa = listingAgeSeconds(a);
    const ba = listingAgeSeconds(b);
    if (aa != null && ba != null) return aa - ba;
    if (aa != null) return -1;
    if (ba != null) return 1;
    return a._index - b._index;
  };
}

// Cache only within the authenticated page session. Never store marketplace
// data in persistent browser storage or share it across users/workspaces.
let listingFeedCache = null;
let favouriteFeedCache = null;
let listingFeedFlight = null;
let favouriteFeedFlight = null;
let listingRenderedRows = null;
let favouriteRenderedRows = null;
let feedEpoch = 0;
const FEED_FRESH_MS = 60000;
function clearListingFeeds() {
  globalThis.CategoryTables?.resetSession();
  feedEpoch++;
  listingFeedCache = favouriteFeedCache = listingFeedFlight = favouriteFeedFlight = null;
  listingRenderedRows = favouriteRenderedRows = null;
  state.listings = [];
  state.vintedFavourites = [];
  state.favouriteSync = {};
  state.favouriteRowsShown = [];
  for (const selector of ["#listings-table", "#favourites-table"]) {
    const host = $(selector);
    if (host) { tableRenderCache.delete(host); host.replaceChildren(); }
  }
}
function invalidateListingFeeds() {
  // Retain the last good rows for display, but force the next navigation to
  // revalidate after a dashboard mutation. Ignore pre-mutation responses.
  feedEpoch++;
  listingFeedFlight = favouriteFeedFlight = null;
  if (listingFeedCache) listingFeedCache.at = 0;
  if (favouriteFeedCache) favouriteFeedCache.at = 0;
}
function renderCachedListingFeed() {
  if (!listingFeedCache || (state.view && state.view !== "listings")) return;
  if (typeof workspaceTabState !== "undefined" && workspaceTabState.listings === "review") return;
  if (state.listings === listingFeedCache.rows && listingRenderedRows === listingFeedCache.rows) return;
  state.listings = listingFeedCache.rows;
  const started = Date.now();
  renderListings();
  listingRenderedRows = listingFeedCache.rows;
  if (typeof diagnosticLog === "function") diagnosticLog("info", "listings.render",
    state.listings.length + " rows · " + (Date.now() - started) + "ms");
}
function renderCachedFavouriteFeed() {
  if (!favouriteFeedCache || (state.view && state.view !== "sourcing")) return;
  if (typeof workspaceTabState !== "undefined" && workspaceTabState.sourcing !== "favourites") return;
  if (state.vintedFavourites === favouriteFeedCache.rows && favouriteRenderedRows === favouriteFeedCache.rows) return;
  state.vintedFavourites = favouriteFeedCache.rows;
  state.favouriteSync = favouriteFeedCache.sync;
  renderVintedFavourites();
  favouriteRenderedRows = favouriteFeedCache.rows;
}
function listingFeedNote() {
  return listingFeedCache?.agePending ? "Listings loaded · recovering missing posting ages…"
    : listingFeedCache?.ageError ? "Listings loaded · historical age recovery failed" : "";
}
function recoverListingAges(snapshot, epoch) {
  if (!snapshot.agePending || snapshot.ageFlight) return;
  snapshot.ageFlight = (async () => {
    const started = Date.now();
    try {
      const data = await api("/api/app/listings?age_only=true");
      if (epoch !== feedEpoch || listingFeedCache !== snapshot || !state.me) return;
      const recovered = new Map((data.listings || []).map(row => [row.id, row]));
      if (typeof diagnosticLog === "function") diagnosticLog("info", "listings.age_recovery",
        recovered.size + " known ages · " + (Date.now() - started) + "ms");
      let changed = false;
      const ageFields = ["listed_at", "listed_at_source", "listed_age_seconds",
        "listed_age_source", "listed_age_text", "age_calculated_at"];
      const rows = snapshot.rows.map(row => {
        const next = recovered.get(row.id);
        if (!next || (!next.listed_at && next.listed_age_seconds == null)) return row;
        if (!ageFields.some(key => row[key] !== next[key])) return row;
        changed = true;
        return {...row, ...Object.fromEntries(ageFields.map(key => [key, next[key]]))};
      });
      if (changed) {
        snapshot.rows = rows;
        renderCachedListingFeed();
      }
    } catch (error) {
      snapshot.ageError = true;
    } finally {
      snapshot.agePending = false;
      snapshot.ageFlight = null;
      if (epoch === feedEpoch && listingFeedCache === snapshot && state.me)
        $("#listings-sync-note").textContent = listingFeedNote();
    }
  })();
}
async function loadListingFeed(force = false) {
  if (!force && listingFeedCache && Date.now() - listingFeedCache.at < FEED_FRESH_MS) {
    renderCachedListingFeed();
    recoverListingAges(listingFeedCache, feedEpoch);
    return;
  }
  if (listingFeedFlight) return listingFeedFlight;
  const epoch = feedEpoch;
  const flight = (async () => {
    const started = Date.now();
    const data = await api("/api/app/listings?recover_ages=false");
    if (epoch !== feedEpoch || !state.me) return;
    if (typeof diagnosticLog === "function") diagnosticLog("info", "listings.initial_feed",
      (data.listings || []).length + " rows · " + (Date.now() - started) + "ms");
    listingFeedCache = {rows:(data.listings || []).filter(row => row.channel !== "biblio"),
      at:Date.now(), agePending:Boolean(data.age_history_pending)};
    renderCachedListingFeed();
    $("#listings-sync-note").textContent = listingFeedNote();
    recoverListingAges(listingFeedCache, epoch);
  })();
  listingFeedFlight = flight;
  try { await flight; }
  finally { if (listingFeedFlight === flight) listingFeedFlight = null; }
}
async function loadFavouriteFeed(force = false) {
  renderCachedFavouriteFeed();
  if (!force && favouriteFeedCache && Date.now() - favouriteFeedCache.at < FEED_FRESH_MS) return;
  if (favouriteFeedFlight) return favouriteFeedFlight;
  const epoch = feedEpoch;
  const flight = (async () => {
    const data = await api("/api/app/vinted-favourites");
    if (epoch !== feedEpoch || !state.me) return;
    favouriteFeedCache = {rows:data.favourites || [], sync:data.sync || {}, at:Date.now()};
    renderCachedFavouriteFeed();
  })();
  favouriteFeedFlight = flight;
  try { await flight; }
  finally { if (favouriteFeedFlight === flight) favouriteFeedFlight = null; }
}
async function listings({force = false} = {}) {
  const epoch = feedEpoch;
  const cached = Boolean(listingFeedCache);
  if (cached) renderCachedListingFeed();
  $("#listings-sync-note").textContent = cached ? "Showing saved listings · checking for changes…" : "Loading listings…";
  const listingTask = loadListingFeed(force).then(() => {
    if (epoch === feedEpoch) $("#listings-sync-note").textContent = listingFeedNote();
  }).catch(error => {
    if (epoch !== feedEpoch) return;
    $("#listings-sync-note").textContent = cached ? "Refresh failed · showing previously loaded listings" : "Could not load listings";
    if (!cached) throw error;
  });
  if (!cached || force) await listingTask;
  else void listingTask.catch(error => flash(error.message, true));
}

function renderListingStats(rows, duplicates) {
  const prices = rows.filter(row => row.price_cents != null && row.price_cents !== "").map(row => Number(row.price_cents)).filter(Number.isFinite);
  const total = prices.reduce((sum, value) => sum + value, 0);
  const average = prices.length ? Math.round(total / prices.length) : null;
  const middle = median(prices);
  const currency = rows.find((row) => row.currency)?.currency || "EUR";
  const favourites = rows.reduce((sum, row) => sum + (Number(row.favourites) || 0), 0);
  const zeroFavourites = rows.filter(row => row.favourites != null && row.favourites !== "" && Number(row.favourites) === 0).length;

  const vinted = rows.filter((row) => row.channel === "vinted");
  const agedVinted = vinted
    .map((row) => ({ row, ageSeconds: listingAgeSeconds(row) }))
    .filter((entry) => entry.ageSeconds != null)
    .sort((a, b) => a.ageSeconds - b.ageSeconds);
  const youngest = agedVinted[0] || null;
  const oldest = agedVinted.length ? agedVinted[agedVinted.length - 1] : null;
  const unknownVinted = vinted.length - agedVinted.length;

  $("#listing-stat-count").textContent = String(rows.length);
  $("#listing-stat-value").textContent = money(total, currency);
  $("#listing-stat-average").textContent = money(average, currency);
  $("#listing-stat-median").textContent = money(middle, currency);
  $("#listing-stat-favourites").textContent = String(favourites);
  $("#listing-stat-zero-favourites").textContent = String(zeroFavourites);
  $("#listing-stat-duplicate-groups").textContent = String(duplicates.duplicateGroups.length);
  $("#listing-stat-duplicates").classList.toggle("has-duplicates", duplicates.duplicateGroups.length > 0);

  $("#listing-stat-age-known").textContent = agedVinted.length + "/" + vinted.length;
  $("#listing-stat-age-unknown").textContent = unknownVinted
    ? unknownVinted + " without a known posting age"
    : (vinted.length ? "Exact or Vinted Uploaded age" : "No Vinted rows in this view");

  const renderEdge = (entry, ageSelector, detailSelector) => {
    if (!entry) {
      $(ageSelector).textContent = "—";
      $(detailSelector).textContent = "No Vinted age available";
      return;
    }
    const shown = listingShownDate(entry.row);
    $(ageSelector).textContent = listingAgeLabel(entry.row);
    $(detailSelector).textContent = shown.text + " · " + entry.row.title;
  };
  renderEdge(youngest, "#listing-stat-youngest-age", "#listing-stat-youngest-detail");
  renderEdge(oldest, "#listing-stat-oldest-age", "#listing-stat-oldest-detail");
}

function renderListings() {
  const category = globalThis.CategoryTables?.category("listing", state.me, renderListings) || "";
  updateOptionalFilterSummaries();
  const rows = (state.listings || []).filter(row => row.channel !== "biblio").map((row, _index) => ({ ...row, _index }));
  const query = $("#listing-search").value.trim().toLowerCase();
  const channel = $("#listing-channel").value;
  const status = $("#listing-status").value;
  const interest = $("#listing-interest").value;
  const duplicateMode = $("#listing-duplicate").value;
  const minimum = parseFloat($("#listing-price-min").value);
  const maximum = parseFloat($("#listing-price-max").value);
  const minCents = Number.isFinite(minimum) ? Math.round(minimum * 100) : null;
  const maxCents = Number.isFinite(maximum) ? Math.round(maximum * 100) : null;
  const sort = $("#listing-sort").value;

  const baseFiltered = rows
    .filter(row => !category || row.inventory_category === category)
    .filter((row) => !channel || row.channel === channel)
    .filter((row) => !status || String(row.status || "").toLowerCase() === status)
    .filter((row) => !query || (
      String(row.title || "").toLowerCase().includes(query)
      || String(row.external_sku || "").toLowerCase().includes(query)
      || String(row.external_id || "").toLowerCase().includes(query)
    ))
    .filter((row) => interest !== "liked" || Number(row.favourites || 0) > 0)
    .filter((row) => interest !== "unliked" || Number(row.favourites || 0) === 0)
    .filter((row) => minCents === null || row.price_cents == null || Number(row.price_cents) >= minCents)
    .filter((row) => maxCents === null || row.price_cents == null || Number(row.price_cents) <= maxCents);

  const duplicates = duplicateInfo(baseFiltered);
  const filtered = baseFiltered
    .filter((row) => duplicateMode !== "duplicates" || duplicates.counts.has(row._index))
    .filter((row) => duplicateMode !== "unique" || !duplicates.counts.has(row._index))
    .sort(listingComparator(sort));

  renderListingStats(filtered, duplicateMode === "unique" ? duplicateInfo(filtered) : duplicates);
  $("#listing-count").textContent = filtered.length + " of " + rows.length;

  // A filter must never add or remove columns: that causes the entire
  // table to jump sideways and changes row wrapping unexpectedly.
  const showFavourites = true;
  const showViews = true;
  const showDate = true;

  let listingsMarkup = filtered.length
    ? '<table><thead><tr><th>Listing</th><th>Marketplace</th><th>Status</th>'
      + (showDate ? "<th>Listed</th><th>Age</th>" : "")
      + (showFavourites ? "<th>Favourites</th>" : "")
      + (showViews ? "<th>Views</th>" : "")
      + '<th>Price</th><th>Actions</th></tr></thead><tbody>'
      + filtered.map((row) => {
        const duplicateCount = duplicates.counts.get(row._index);
        const title = row.url
          ? '<a href="' + esc(row.url) + '" target="_blank" rel="noreferrer">' + esc(row.title) + "</a>"
          : esc(row.title);
        return '<tr class="' + (duplicateCount ? "duplicate-row" : "") + '">'
          + '<td><div class="title">' + title
          + (duplicateCount ? '<span class="duplicate-pill">' + duplicateCount + " copies</span>" : "")
          + '</div><div class="sub">' + esc(row.external_sku || row.external_id || "") + "</div>"
          + biblioListingDetails(row) + "</td>"
          + "<td>" + marketplaceListingBadge(row) + "</td>"
          + "<td>" + esc(row.status) + "</td>"
          + (showDate ? (() => {
            const shown = listingShownDate(row);
            const approximate = shown.approximate
              ? '<div class="sub">'
                + (String(row.listed_age_source || "").startsWith("vinted_page")
                  ? "from Vinted Uploaded field"
                  : "from Vinted relative age")
                + "</div>"
              : "";
            return '<td>' + shown.text + approximate
              + '</td><td>' + listingAgeLabel(row) + approximate + '</td>';
          })() : "")
          + (showFavourites ? "<td>" + esc(row.favourites == null ? "—" : row.favourites) + "</td>" : "")
          + (showViews ? "<td>" + esc(row.views == null ? "—" : row.views) + "</td>" : "")
          + "<td>" + money(row.price_cents, row.currency) + "</td>"
          + '<td class="row-actions">'
          + listingCrossListAction(row)
          + "</td></tr>";
      }).join("")
      + "</tbody></table>"
    : '<div class="empty">No matching listings.</div>';
  listingsMarkup = globalThis.CategoryTables?.markup("listing", listingsMarkup, filtered) || listingsMarkup;
  if (replaceStableTable("#listings-table", listingsMarkup)) bindCrossListButtons();
}

function favouriteComparator(sort) {
  const number = (value, fallback = -1) => {
    const parsed = value == null || value === "" ? NaN : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  if (sort === "price-asc") {
    return (a, b) => number(a.price_cents, Infinity) - number(b.price_cents, Infinity);
  }
  if (sort === "price-desc") {
    return (a, b) => number(b.price_cents, -1) - number(a.price_cents, -1);
  }
  if (sort === "likes-desc") {
    return (a, b) => number(b.favourites, 0) - number(a.favourites, 0)
      || String(a.title || "").localeCompare(String(b.title || ""));
  }
  if (sort === "title-asc") {
    return (a, b) => String(a.title || "").localeCompare(
      String(b.title || ""), undefined, { sensitivity: "base" });
  }
  return (a, b) => {
    const aa = Date.parse(a.first_seen_at || "") || 0;
    const ba = Date.parse(b.first_seen_at || "") || 0;
    return ba - aa || String(a.title || "").localeCompare(String(b.title || ""));
  };
}

function filteredVintedFavourites() {
  const category = globalThis.CategoryTables?.category("favourite", state.me, renderVintedFavourites) || "";
  const query = $("#favourite-search").value.trim().toLowerCase();
  const status = $("#favourite-status").value;
  const sort = $("#favourite-sort").value;
  return (state.vintedFavourites || [])
    .filter(row => !category || row.inventory_category === category)
    .filter((row) => !status || String(row.status || "").toLowerCase() === status)
    .filter((row) => {
      if (!query) return true;
      const metadata = row.metadata || {};
      return [
        row.title, row.seller, row.external_id, metadata.brand, metadata.category,
        metadata.size, metadata.condition, metadata.color, metadata.material, metadata.description, row.url,
      ].some(value => String(value || "").toLowerCase().includes(query));
    })
    .sort(favouriteComparator(sort));
}

function favouriteAge(row) {
  return listingAgeLabel({...row, channel: "vinted"});
}

function favouriteHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}

function renderVintedFavourites() {
  const rows = filteredVintedFavourites();
  state.favouriteRowsShown = rows;
  $("#favourite-count").textContent = rows.length + " of " + (state.vintedFavourites || []).length;
  const sync = state.favouriteSync || {};
  const latest = (state.vintedFavourites || [])
    .map(row => Date.parse(row.last_seen_at || "")).filter(Number.isFinite).sort((a,b) => b-a)[0];
  const note = sync.state === "partial"
    ? "Vinted returned " + sync.received + " favourites (reported " + (sync.reported ?? "unknown") + "). Saved; no removals on an incomplete snapshot."
    : sync.state === "failed" || sync.state === "skipped"
      ? "Latest favourites sync failed or was skipped. Previously saved favourites are retained."
      : sync.state === "complete"
        ? "Synced " + sync.received + " favourites."
        : latest ? "Last saved favourites: " + new Date(latest).toLocaleString()
          : "No Vinted favourites synced yet · Chrome Bridge 3.4.23 or newer required.";
  const detailed = (state.vintedFavourites || []).filter(row => row.detail_complete).length;
  $("#favourites-sync-note").textContent = note + (sync.at ? " · " + new Date(sync.at).toLocaleString() : "")
    + " · Item pages read: " + detailed + "/" + (state.vintedFavourites || []).length
    + ". Open a favourite on Vinted and run a manual Bridge sync to prioritize its full details.";
  const markup = rows.length
    ? '<table class="favourites-grid"><thead><tr><th>Favourite</th><th class="favourite-number">Price</th><th>Seller</th><th>Actions</th>'
      + '<th>Status</th><th class="favourite-number">Favourites</th><th>Listing age</th><th>Details</th></tr></thead><tbody>'
      + rows.map(row => {
        const metadata = row.metadata || {};
        const url = favouriteHttpUrl(row.url);
        const title = url ? '<a href="' + esc(url) + '" target="_blank" rel="noreferrer">' + esc(row.title) + "</a>" : esc(row.title);
        const photos = (row.image_urls || []).map(favouriteHttpUrl).filter(Boolean);
        const photo = photos[0] ? '<img class="favourite-thumb" loading="lazy" referrerpolicy="no-referrer" src="' + esc(photos[0]) + '" alt="">' : "";
        const fields = favouriteFields(row);
        const info = Object.entries(fields).filter(([key,value]) =>
          !["Title","Price","Seller","Status","Favourites","Listing age","Item ID","Description","Photo URLs","URL"].includes(key)
          && value !== null && value !== undefined && value !== "");
        const detail = '<details class="favourite-expanded"><summary>' + esc(
          [metadata.brand,metadata.size,metadata.condition].filter(Boolean).join(" · ") || (row.detail_complete ? "Full item details" : "List data only")
        ) + '</summary><dl>' + info.map(([key,value])=>'<dt>'+esc(key)+'</dt><dd>'+esc(value)+'</dd>').join("") + '</dl>'
          + (metadata.description?'<div class="favourite-description">'+esc(metadata.description)+'</div>':"")
          + (url?'<a class="favourite-url" href="'+esc(url)+'" target="_blank" rel="noreferrer">Open on Vinted</a>':"")
          + '</details>';
        return '<tr data-favourite-id="' + esc(row.id) + '">'
          + '<td class="favourite-item"><div class="favourite-title">' + photo + '<div class="favourite-title-text"><div class="title">' + title + '</div><div class="sub">'
            + esc(row.external_id || "") + " · " + photos.length + " saved photo" + (photos.length === 1 ? "" : "s")
            + (row.detail_complete ? "" : " · Details incomplete") + "</div></div></div></td>"
          + '<td class="favourite-number">' + (row.price_cents == null ? "—" : money(row.price_cents, row.currency)) + "</td>"
          + "<td>" + esc(row.seller || "—") + "</td>"
          + '<td class="favourite-actions"><button class="btn primary" type="button" data-reseller-action="assess" data-id="'+esc(row.id)+'">Assess</button><button class="btn" type="button" data-favourite-action="image">Copy photos</button>'
          + '<button class="btn" type="button" data-favourite-action="text">Copy text</button>'
          + '<button class="btn" type="button" data-favourite-action="download">Download photos</button></td>'
          + "<td>" + esc(row.status || "—") + "</td>"
          + '<td class="favourite-number">' + esc(row.favourites ?? "—") + "</td>"
          + "<td>" + esc(favouriteAge(row)) + "</td>"
          + '<td class="favourite-details">' + detail + '</td></tr>';

      }).join("") + "</tbody></table>"
    : '<div class="empty">No matching Vinted favourites. Run a Chrome Bridge sync to import them.</div>';
  const host = $("#favourites-table");
  const openDetails = new Set(Array.from(host.querySelectorAll("details[open]"), node => node.closest("[data-favourite-id]")?.dataset.favouriteId));
  const configured = globalThis.CategoryTables?.markup("favourite", markup, rows) || markup;
  if (replaceStableTable("#favourites-table", configured)) {
    host.querySelectorAll("[data-favourite-id]").forEach(row => {
      if (openDetails.has(row.dataset.favouriteId) && row.querySelector("details")) row.querySelector("details").open = true;
    });
  }
}

function favouriteFields(row) {
  const metadata = row.metadata || {};
  return {
    "Title": row.title, "Item ID": row.external_id, "Seller": row.seller,
    "Brand": metadata.brand, "Category": metadata.category, "Size": metadata.size,
    "Condition": metadata.condition, "Colour": metadata.color, "Material": metadata.material,
    "Description": metadata.description, "ISBN": metadata.isbn, "Author": metadata.author,
    "Publisher": metadata.publisher, "Language": metadata.language,
    "Status": row.status, "Favourites": row.favourites, "Views": row.views,
    "Price": row.price_cents == null ? "" : money(row.price_cents,row.currency),
    "Listed at": row.listed_at, "Listing age": favouriteAge(row),
    "Age source": row.listed_at_source || row.listed_age_source,
    "Original age text": row.listed_age_text, "Age observed at": row.age_observed_at,
    "First seen": row.first_seen_at, "Last synced": row.last_seen_at,
    "Details": row.detail_complete ? "Item page read" : "List data; item page not yet read",
    "URL": row.url, "Photo count": (row.image_urls || []).length,
    "Photo URLs": (row.image_urls || []).join(" | "),
  };
}

function favouriteTsvCell(value) {
  return String(value == null ? "" : value).replace(/[\t\r\n]+/g, " ").trim();
}

function favouritesAsTsv(rows) {
  if (!rows.length) return "";
  const headers = Object.keys(favouriteFields(rows[0]));
  const lines = rows.map(row => Object.values(favouriteFields(row)).map(favouriteTsvCell).join("\t"));
  return [headers.join("\t"), ...lines].join("\n");
}

function favouriteAsText(row) {
  return Object.entries(favouriteFields(row))
    .filter(([,v]) => v !== null && v !== undefined && String(v).trim() !== "")
    .map(([k,v]) => k + ": " + String(v)).join("\n");
}

async function favouriteExportFetch(url, options = {}) {
  const response = await fetch(url, {credentials: "same-origin", ...options});
  if (!response.ok) throw new Error("Export failed (HTTP " + response.status + ").");
  const blob = await response.blob();
  return {blob, available: Number(response.headers.get("X-Photos-Available") || 0),
    total: Number(response.headers.get("X-Photos-Total") || 0)};
}

function favouriteImageExport(row) {
  return favouriteExportFetch("/api/app/vinted-favourites/" + encodeURIComponent(row.id) + "/export.png");
}

function downloadFavouriteBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function favouritePhotoNotice(result) {
  return result.total === 0 ? " No photo URLs available yet."
    : result.available < result.total ? " " + result.available + "/" + result.total + " photos available; missing photos are marked."
    : " " + result.available + " saved photos included.";
}

async function copyTextCompat(value) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; } catch {}
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.className = "clipboard-copy-buffer";
  const previous = document.activeElement;
  document.body.appendChild(input);
  try {
    input.focus();
    input.select();
    if (!document.execCommand("copy")) throw new Error("Browser refused text copying");
  } finally { input.remove(); previous?.focus?.(); }
}
function openFavouriteCopyPage(row) {
  const requestId = Date.now() + "-" + Math.random();
  return new Promise((resolve, reject) => {
    const listener = event => {
      if (event.source !== window || event.origin !== location.origin ||
          event.data?.type !== "reseller-favourite-copy-response" || event.data.id !== requestId) return;
      clearTimeout(timer);
      window.removeEventListener("message", listener);
      if (event.data.result?.ok) resolve({copyPage:true});
      else reject(new Error(event.data.result?.error || "Could not open the secure copy page"));
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", listener);
      reject(new Error("Update or reload the Chrome Bridge to copy images on an HTTP dashboard"));
    }, 5000);
    window.addEventListener("message", listener);
    window.postMessage({type:"reseller-favourite-copy-request",id:requestId,itemId:row.id,
      workspaceId:state.me?.workspace?.id}, location.origin);
  });
}
async function copyFavouriteImage(row) {
  // Start ClipboardItem.write during the click, not after network awaits.
  // PNG is a photo-only sheet; item details are copied as plain text.
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined")
    return openFavouriteCopyPage(row);
  const result = favouriteImageExport(row);
  try {
    await navigator.clipboard.write([new ClipboardItem({"image/png": result.then(r => r.blob)})]);
    return result;
  } catch {
    // Observe the export promise even if the clipboard call was rejected.
    void result.catch(()=>{});
    return openFavouriteCopyPage(row);
  }
}

$("#favourites-table").addEventListener("click", async event => {
  const button = event.target.closest("[data-favourite-action]");
  if (!button) return;
  const id = button.closest("[data-favourite-id]")?.dataset.favouriteId;
  const row = (state.vintedFavourites || []).find(item => item.id === id);
  if (!row) return;
  button.disabled = true;
  try {
    const action = button.dataset.favouriteAction;
    if (action !== "text" && !(row.image_urls || []).length) {
      throw new Error("No saved photos. Open the favourite on Vinted and sync its details.");
    }
    if (action === "text") {
      await copyTextCompat(favouriteAsText(row));
      flash("Item details copied as plain text.");
    } else if (button.dataset.favouriteAction === "image") {
      const result = await copyFavouriteImage(row);
      if (result.copyPage) flash("Secure copy page opened. Click Copy photos there.");
      else flash("Photo sheet copied." + favouritePhotoNotice(result)
        + (row.detail_complete ? "" : " Item details are incomplete; more photos may exist."));
    } else {
      const result = await favouriteImageExport(row);
      downloadFavouriteBlob(result.blob, "vinted-" + row.external_id + "-photos.png");
      flash("Photo sheet downloaded." + favouritePhotoNotice(result)
        + (row.detail_complete ? "" : " Item details are incomplete; more photos may exist."));
    }
  } catch (error) {
    flash(error.message + " You can use Copy text or Download photos instead.", true);
  } finally { button.disabled = false; }
});

async function refreshVintedFavourites() {
  await loadFavouriteFeed(true);
}

[
  "#listing-search",
  "#listing-price-min",
  "#listing-price-max",
].forEach((selector) => {
  $(selector).addEventListener("input", renderListings);
});
[
  "#listing-channel",
  "#listing-status",
  "#listing-interest",
  "#listing-duplicate",
  "#listing-sort",
].forEach((selector) => {
  $(selector).addEventListener("change", renderListings);
});

$("#listing-stat-duplicates").onclick = () => {
  $("#listing-duplicate").value = "duplicates";
  renderListings();
};

$("#listing-stat-youngest").onclick = () => {
  $("#listing-channel").value = "vinted";
  $("#listing-sort").value = "newest";
  globalThis.CategoryTables?.resetCategory("listing");
  renderListings();
};

$("#listing-stat-oldest").onclick = () => {
  $("#listing-channel").value = "vinted";
  $("#listing-sort").value = "oldest";
  renderListings();
};


["#listing-stat-youngest", "#listing-stat-oldest", "#listing-stat-duplicates"].forEach(selector => {
  // Insights can change filters, but the resulting listings are in Browse.
  $(selector).addEventListener("click", () => activateWorkspaceTab("listings", "browse"));
});

$("#listings-refresh").onclick = async () => {
  const button = $("#listings-refresh");
  button.disabled = true;
  try { await listings({force:true}); }
  catch (error) { flash("Could not refresh listings: " + error.message, true); }
  finally { button.disabled = false; }
};

$("#listing-reset").onclick = () => {
  $("#listing-search").value = "";
  $("#listing-channel").value = "";
  $("#listing-status").value = "active";
  $("#listing-interest").value = "";
  $("#listing-duplicate").value = "";
  $("#listing-price-min").value = "";
  $("#listing-price-max").value = "";
  $("#listing-sort").value = "newest";
  globalThis.CategoryTables?.resetCategory("listing");
  renderListings();
};

$("#favourite-search").addEventListener("input", renderVintedFavourites);
["#favourite-status", "#favourite-sort"].forEach((selector) => {
  $(selector).addEventListener("change", renderVintedFavourites);
});
$("#favourite-reset").onclick = () => {
  $("#favourite-search").value = "";
  $("#favourite-status").value = "";
  $("#favourite-sort").value = "recent";
  globalThis.CategoryTables?.resetCategory("favourite");
  renderVintedFavourites();
};
$("#favourites-refresh").onclick = async () => {
  const button = $("#favourites-refresh");
  button.disabled = true;
  try {
    await refreshVintedFavourites();
  } catch (error) {
    flash("Could not refresh favourites: " + error.message, true);
  } finally {
    button.disabled = false;
  }
};
$("#favourites-copy").onclick = async () => {
  const rows = state.favouriteRowsShown || [];
  if (!rows.length) return flash("There are no shown favourites to copy.", true);
  try {
    await copyTextCompat(favouritesAsTsv(rows));
    flash(rows.length + " favourite" + (rows.length === 1 ? "" : "s") + " copied.");
  } catch {
    flash("Could not copy automatically. Select the table rows and copy them manually.", true);
  }
};

$("#favourites-photos").onclick = async () => {
  const rows = state.favouriteRowsShown || [];
  if (!rows.length) return flash("There are no shown favourites to export.", true);
  // One item can be pasted as a real image; multiple items use a real-photo PDF.
  if (rows.length === 1) {
    if (!(rows[0].image_urls || []).length) return flash("No saved photos. Open the favourite on Vinted and sync its details.", true);
    const button = $("#favourites-photos");
    button.disabled = true;
    try {
      const result = await copyFavouriteImage(rows[0]);
      if (result.copyPage) flash("Secure copy page opened. Click Copy photos there.");
      else flash("Photo sheet copied." + favouritePhotoNotice(result)
        + (rows[0].detail_complete ? "" : " Item details are incomplete; more photos may exist."));
    } catch (error) { flash(error.message + " Use the row's Download photos button.", true); }
    finally { button.disabled = false; }
    return;
  }
  if (rows.length > 15) return flash("Filter to at most 15 favourites per photo PDF. Copy shown text has no such limit.", true);
  const button = $("#favourites-photos");
  button.disabled = true;
  try {
    flash("Preparing photo PDF…");
    const result = await favouriteExportFetch("/api/app/vinted-favourites/export.pdf", {
      method: "POST", headers: {"Content-Type":"application/json", "X-CSRF-Token":csrf()},
      body: JSON.stringify({ids: rows.map(row => row.id)}),
    });
    downloadFavouriteBlob(result.blob, "vinted-favourites.pdf");
    flash("Photo PDF downloaded; attach it to the chat." + favouritePhotoNotice(result));
  } catch (error) { flash(error.message, true); }
  finally { button.disabled = false; }
};

async function loadAcquisitionCosts(){
  // Cost history and suggested purchases share the existing sales data.
  await sales();
}
async function sales() {
   // Revenue must display even if order rows or optional cost suggestions fail.
  const revenueTask = showRevenueSummary("#sales-lifetime-metrics");
  const [rowsResult, costsResult] = await Promise.allSettled([
    api("/api/app/sales"),
    api("/api/app/purchase-cost-suggestions"),
  ]);
  state.salesSummary = await revenueTask;
  state.salesRows = rowsResult.status === "fulfilled" ? (rowsResult.value.sales || []) : [];
  state.purchaseCostSuggestions = costsResult.status === "fulfilled"
    ? costsResult.value : {suggestions:[],count:0,ambiguous_count:0,unmatched_count:0};
  renderSales();
  if (rowsResult.status === "rejected") {
    $("#sales-table").innerHTML = '<div class="empty">Could not load order rows: '
      + esc(rowsResult.reason?.message || "Unknown error") + '</div>';
  }
}

function renderPurchaseCostSuggestions() {
  const data = state.purchaseCostSuggestions || {};
  const rows = data.suggestions || [];
  const card = $("#purchase-cost-card");
  const visible = workspaceTabState.finance === "costs";
  card.classList.toggle("hidden", !visible);

  const parts = [];
  if (rows.length) parts.push(rows.length + " suggestion" + (rows.length === 1 ? "" : "s"));
  if (data.ambiguous_count) parts.push(data.ambiguous_count + " ambiguous");
  if (data.unmatched_count) parts.push(data.unmatched_count + " unmatched history");
  $("#purchase-cost-summary").textContent = parts.join(" · ") || "No cost suggestions";

  $("#purchase-cost-suggestions").innerHTML = rows.length
    ? '<table class="editable-table"><thead><tr><th>Purchase</th><th>Matched stock</th><th>Match</th><th>Order amount</th><th>Cost to record</th><th></th></tr></thead><tbody>'
      + rows.map((row) => {
        const purchase = row.purchase;
        const item = row.item;
        const euros = purchase.total_cents == null ? "" : (Number(purchase.total_cents) / 100).toFixed(2);
        return '<tr data-purchase-cost-id="' + esc(row.id) + '">'
          + '<td><div class="title">' + esc(purchase.title) + '</div><div class="sub">'
          + esc(dateOnly(purchase.occurred_at)) + " · " + esc(purchase.external_order_id || "") + "</div></td>"
          + '<td><div class="title">' + esc(item.title) + '</div><div class="sub">' + esc(item.sku) + " · " + esc(item.status) + "</div></td>"
          + '<td>' + esc(row.match_reason) + '</td>'
          + '<td>' + money(purchase.total_cents, purchase.currency) + '</td>'
          + '<td><input class="purchase-cost-input" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(euros) + '" aria-label="Acquisition cost"></td>'
          + '<td><button class="btn primary purchase-cost-apply" type="button" data-purchase-id="' + esc(purchase.id)
          + '" data-item-id="' + esc(item.id) + '">Apply cost</button></td></tr>';
      }).join("")
      + "</tbody></table>"
    : '<div class="empty">No unambiguous purchase-to-stock cost matches need review.</div>';

  $$(".purchase-cost-apply").forEach((button) => {
    button.onclick = async () => {
      const row = button.closest("tr");
      const input = row?.querySelector(".purchase-cost-input");
      const value = Number(input?.value);
      if (!Number.isFinite(value) || value < 0) {
        return flash("Enter a valid acquisition cost.", true);
      }
      try {
        await api("/api/app/purchases/" + button.dataset.purchaseId + "/apply-cost", {
          method: "POST",
          body: JSON.stringify({
            inventory_item_id: button.dataset.itemId,
            cost_cents: Math.round(value * 100),
          }),
        });
        flash("Acquisition cost recorded.");
        await sales();
      } catch (error) {
        flash(error.message, true);
      }
    };
  });
}

function saleQuantityControls(sale) {
  if (sale.direction !== "sell" || sale.counts_as_sold === false
      || /cancel|refund|fail/i.test(sale.status || "")) return "—";
  const count = Number.isInteger(Number(sale.book_quantity)) && sale.book_quantity != null
    ? Number(sale.book_quantity) : null;
  const source = sale.quantity_source === "manual" ? "Manually entered"
    : sale.quantity_source === "marketplace" ? "From marketplace"
    : sale.quantity_source === "title_bundle" ? "Estimated from bundle title"
    : sale.quantity_source === "title_single" ? "Assumed 1 item from title"
    : "Unknown · check title";
  return '<div class="sale-quantity-edit"><label class="sub">' + esc(source)
    + '<input class="sale-quantity-input" type="number" min="1" max="1000" step="1"'
    + ' value="' + esc(count == null ? "" : count) + '" placeholder="Unknown"'
    + ' aria-label="Number of listings in ' + esc(sale.title || sale.external_order_id) + '"></label>'
    + '<button class="btn sale-quantity-save" type="button" data-id="' + esc(sale.id)
    + '">Save listing count</button></div>';
}

function saleCostControls(sale) {
  if (sale.direction !== "sell" || sale.counts_as_sold === false
      || /cancel|refund|fail/i.test(sale.status || "")) return "—";
  const recorded = sale.acquisition_cost_cents != null;
  const value = recorded ? (Number(sale.acquisition_cost_cents) / 100).toFixed(2) : "";
  const source = ["default_listing","default_listing_assumed_quantity",
    "default_book","default_book_assumed_quantity"].includes(sale.acquisition_cost_source)
    ? "Listing default (estimated)"
    : sale.acquisition_cost_source === "estimated_bulk"
    || sale.acquisition_cost_source === "average_bulk" ? "Estimated"
    : sale.acquisition_cost_source === "manual_sale" ? "Manually recorded"
    : recorded ? "From inventory" : "Cost missing";
  const perListing = sale.acquisition_cost_source === "estimated_bulk"
    ? ' · ' + money(sale.acquisition_unit_cost_cents, sale.currency) + ' per listing' : "";
  return '<div class="sale-cost-edit"><label class="sub">' + esc(source) + perListing
    + '<input class="sale-cost-input" type="number" min="0" step="0.01" inputmode="decimal"'
    + ' value="' + esc(value) + '" placeholder="e.g. 1.00"'
    + ' aria-label="Total acquisition cost for ' + esc(sale.title || sale.external_order_id) + '"></label>'
    + '<button class="btn sale-cost-save" type="button" data-id="' + esc(sale.id) + '">Save cost</button>'
    + '<button class="btn sale-cost-clear" type="button" data-id="' + esc(sale.id)
    + '" title="Clear the sale override and return to the inventory or default listing cost">Use default</button></div>';
}

function bindSaleCostEditors(rootSelector) {
  $$(rootSelector + " .sale-quantity-save").forEach(button => {
    button.onclick = async () => {
      const input = button.closest(".sale-quantity-edit")?.querySelector(".sale-quantity-input");
      const raw = String(input?.value || "").trim();
      if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 1000)
        return flash("Enter a valid number of listings (1–1000).", true);
      button.disabled = true;
      try {
        await api("/api/app/sales/" + encodeURIComponent(button.dataset.id) + "/book-quantity",{
          method:"PATCH",body:JSON.stringify({quantity:Number(raw)}),
        });
        flash("Order item count saved; any per-item historical estimates updated.");
        await sales();
      } catch(error) {flash(error.message,true);button.disabled=false;}
    };
  });
  $$(rootSelector + " .sale-cost-save").forEach(button => {
    button.onclick = async () => {
      const input = button.closest(".sale-cost-edit")?.querySelector(".sale-cost-input");
      const raw = String(input?.value || "").trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
        return flash("Enter a purchase cost with up to two decimals.", true);
      }
      button.disabled = true;
      try {
        await api("/api/app/sales/" + encodeURIComponent(button.dataset.id) + "/acquisition-cost", {
          method: "PATCH",
          body: JSON.stringify({cost_cents: Math.round(Number(raw) * 100)}),
        });
        flash("Historical sale cost saved.");
        await sales();
      } catch (error) { flash(error.message, true); button.disabled = false; }
    };
  });
   $$(rootSelector + " .sale-cost-clear").forEach(button => {
    button.onclick = async () => {
      if (!window.confirm("Clear this sale exception? The item cost or default listing cost will be used instead.")) return;
      button.disabled = true;
      try {
        await api("/api/app/sales/" + encodeURIComponent(button.dataset.id) + "/acquisition-cost", {
          method: "PATCH", body: JSON.stringify({cost_cents: null}),
        });
        flash("Sale override cleared.");
        await sales();
      } catch (error) { flash(error.message, true); button.disabled = false; }
    };
  });
}

function renderSaleCostHistory() {
  const defaultCents = (state.me?.workspace?.settings?.default_listing_cost_cents ?? state.me?.workspace?.settings?.default_book_cost_cents);
  $("#sales-default-listing-cost").textContent = defaultCents == null
    ? "No default listing purchase cost set. Choose an amount in Settings → Account; until then, unrecorded acquisition costs remain unknown."
    : "Your default acquisition cost is " + money(defaultCents, "EUR")
      + " per listing. A listing containing several books counts once. "
      + "An order containing several separate listings counts once for each listing; "
      + "unknown order quantities are provisionally treated as one listing.";
  const valid=(state.salesRows || []).filter(s=>s.direction==="sell"
    && s.counts_as_sold !== false && !/cancel|refund|fail/i.test(s.status || ""));
  const priced=valid.filter(s=>s.total_cents!=null);
  const known=priced.filter(s=>s.acquisition_cost_cents!=null);
  const estimates=known.filter(s=>["estimated_bulk","average_bulk","default_listing","default_listing_assumed_quantity","default_book","default_book_assumed_quantity"].includes(s.acquisition_cost_source));
  const unknownCounts=valid.filter(s=>s.book_quantity==null);
  const inferredCounts=valid.filter(s=>["title_bundle","title_single"].includes(s.quantity_source));
  $("#sale-cost-data-quality").textContent=
    known.length+" of "+priced.length+" priced completed orders have acquisition costs · "
    +estimates.length+" estimated costs · "+inferredCounts.length
    +" title-inferred item counts · "+unknownCounts.length
    +" unknown item counts. Review estimates and correct bundles or sets as needed.";
  const filter = $("#sale-cost-history-filter").value;
  const rows = (state.salesRows || []).filter(sale => sale.direction === "sell"
    && sale.counts_as_sold !== false && !/cancel|refund|fail/i.test(sale.status || "")
    && (filter === "all" || (filter === "missing" ? sale.acquisition_cost_cents == null
      : filter === "unknown" ? (sale.book_quantity == null
          || ["title_bundle","title_single"].includes(sale.quantity_source))
      : sale.acquisition_cost_cents != null)));
  $("#sale-cost-history-count").textContent = rows.length + " shown in loaded history.";
  $("#sale-cost-history-table").innerHTML = rows.length
    ? '<table><thead><tr><th>Date</th><th>Marketplace</th><th>Sold item</th><th>Sale price</th><th>Listings in order</th><th>Total acquisition cost</th></tr></thead><tbody>'
      + rows.map(sale => '<tr><td>' + esc(when(sale.occurred_at))
        + '</td><td>' + esc(sale.channel) + '</td><td>' + esc(sale.title || sale.external_order_id)
        + (sale.inventory_item_id ? '' : '<div class="sub">Not linked to inventory</div>')
        + '</td><td>' + money(sale.total_cents,sale.currency)
        + '</td><td>' + saleQuantityControls(sale)
        + '</td><td>' + saleCostControls(sale) + '</td></tr>').join("")
      + '</tbody></table>'
    : '<div class="empty">No matching sales. Try “All completed sales”.</div>';
  bindSaleCostEditors("#sale-cost-history-table");
}

let saleCostBulkPreview = null;
function invalidateSaleCostBulkPreview() {
  saleCostBulkPreview = null;
  $("#sale-cost-backfill-apply").disabled = true;
  $("#sale-cost-backfill-preview").textContent = "Preview before applying. Existing acquisition costs are kept unless overwrite is selected.";
}
function saleCostBulkPayload(preview=true) {
  const raw=$("#sale-cost-backfill-value").value.trim();
  const currency=$("#sale-cost-backfill-currency").value.trim().toUpperCase();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw Error("Enter a valid cost per listing.");
  if (!/^[A-Z]{3}$/.test(currency)) throw Error("Enter a valid three-letter currency.");
  return {
    cost_cents:Math.round(Number(raw)*100), currency,
    scope:$("#sale-cost-backfill-scope").value,
    overwrite_existing:$("#sale-cost-backfill-overwrite").checked,
    assume_one_when_unknown:$("#sale-cost-backfill-assume-one").checked,preview,
  };
}
["sale-cost-backfill-value","sale-cost-backfill-currency","sale-cost-backfill-scope",
  "sale-cost-backfill-overwrite","sale-cost-backfill-assume-one"].forEach(id=>{
    $("#"+id).addEventListener("input",invalidateSaleCostBulkPreview);
    $("#"+id).addEventListener("change",invalidateSaleCostBulkPreview);
  });
$("#sale-cost-backfill-preview-btn").onclick = async () => {
  const button=$("#sale-cost-backfill-preview-btn");
  let payload;
  try {payload=saleCostBulkPayload();} catch(error){return flash(error.message,true);}
  button.disabled=true;
  try {
    const result=await api("/api/app/sales/average-cost",{
      method:"POST",body:JSON.stringify(payload),
    });
    if (JSON.stringify(saleCostBulkPayload())!==JSON.stringify(payload)) return;
    saleCostBulkPreview={payload,result};
    $("#sale-cost-backfill-preview").textContent=
      (result.eligible_books ?? result.eligible_sales) + " listings across "
      + result.eligible_sales + " historical sales to update; "
      + result.already_costed + " existing costs preserved; "
      + result.other_currency + " other-currency sales excluded. "
      + (result.skipped_unknown_quantity_sales || 0) + " orders skipped because listing count is unknown. "
      + (result.assumed_one_quantity_sales || 0) + " unknown orders assumed to contain one listing. "
      + (result.inferred_quantity_sales || 0) + " orders have title-inferred item counts. "
      + money(result.estimated_cost_cents,payload.currency) + " estimated purchase costs. "
      + result.with_sale_amount + " affected sales have a known selling price.";
    $("#sale-cost-backfill-apply").disabled = result.eligible_sales === 0;
  } catch(error){flash(error.message,true);}
  finally {button.disabled=false;}
};
$("#sale-cost-backfill-form").onsubmit=async(event)=>{
  event.preventDefault();
  const previous=saleCostBulkPreview;
  let payload;
  try {payload=saleCostBulkPayload(false);}catch(error){return flash(error.message,true);}
  if(!previous || JSON.stringify({...payload,preview:true})!==JSON.stringify(previous.payload))
    return flash("Preview the current batch settings before applying.",true);
  if (!window.confirm("Record "+money(payload.cost_cents,payload.currency)
      +" PER LISTING for "+(previous.result.eligible_books ?? previous.result.eligible_sales)
      +" listings in "+previous.result.eligible_sales+" orders?"
      +(previous.result.assumed_one_quantity_sales
        ? " WARNING: "+previous.result.assumed_one_quantity_sales+" orders have unknown quantities; one listing is assumed." : "")
      +(payload.overwrite_existing?" ALL existing costs will be overwritten.":"")))return;
  const button=$("#sale-cost-backfill-apply");button.disabled=true;
  try {
    const result=await api("/api/app/sales/average-cost",{
      method:"POST",body:JSON.stringify(payload),
    });
    invalidateSaleCostBulkPreview();
    flash("Per-listing costs applied to "+result.updated+" sales.");
    await sales();
  }catch(error){flash(error.message,true);invalidateSaleCostBulkPreview();}
};
$("#sale-cost-history-filter").onchange=renderSaleCostHistory;

function renderSales() {
  const category = globalThis.CategoryTables?.category("sales", state.me, renderSales) || "";
  const direction = $("#sales-direction").value;
  const stateFilter = $("#sales-state").value;
  const channel = $("#sales-channel").value;
  const query = $("#sales-search").value.trim().toLowerCase();

  const rows = (state.salesRows || []).filter((sale) => {
    if (category && sale.inventory_category !== category) return false;
    if (direction && sale.direction !== direction) return false;
    if (stateFilter === "open" && sale.is_closed) return false;
    if (stateFilter === "closed" && !sale.is_closed) return false;
    if (channel && sale.channel !== channel) return false;
    if (query) {
      const haystack = [sale.title, sale.counterparty, sale.external_order_id, sale.status]
        .map((value) => String(value || "").toLowerCase())
        .join(" ");
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  $("#sales-count").textContent = rows.length + " of " + state.salesRows.length;
  renderPurchaseCostSuggestions();
  renderSaleCostHistory();
  let salesMarkup = rows.length
    ? '<table><thead><tr><th>Date</th><th>Channel</th><th>Item</th><th>Person</th><th>Direction</th><th>Status</th><th>Amount</th><th>Books</th><th>Total acquisition cost</th></tr></thead><tbody>'
      + rows.map((sale) =>
        "<tr><td>" + esc(when(sale.occurred_at)) + '</td><td><span class="pill '
        + esc(sale.channel) + '">' + esc(sale.channel) + "</span></td><td>"
        + esc(sale.title || "—") + "</td><td>" + esc(sale.counterparty || "—")
        + "</td><td>" + esc(sale.direction) + "</td><td>"
        + esc(sale.status || "—") + "</td><td>" + money(sale.total_cents, sale.currency)
        + "</td><td>" + saleQuantityControls(sale)
        + "</td><td>" + saleCostControls(sale)
        + (sale.direction==="sell" ? '<button class="btn" type="button" data-reseller-action="sale" data-id="'+esc(sale.id)+'">Costs</button>' : '') + "</td></tr>"
      ).join("")
      + "</tbody></table>"
    : '<div class="empty">No matching orders.</div>';
  salesMarkup = globalThis.CategoryTables?.markup("sales", salesMarkup, rows) || salesMarkup;
  replaceStableTable("#sales-table", salesMarkup);
  bindSaleCostEditors("#sales-table");
}

["#sales-direction", "#sales-state", "#sales-channel"].forEach((selector) => {
  $(selector).addEventListener("change", renderSales);
});
$("#sales-search").addEventListener("input", renderSales);
$("#sales-reset").onclick = () => {
  $("#sales-direction").value = "sell";
  $("#sales-state").value = "";
  $("#sales-channel").value = "";
  $("#sales-search").value = "";
  globalThis.CategoryTables?.resetCategory("sales");
  renderSales();
};

function seriesChart(target, points, valueKey, { moneyValues = false, currency = "EUR" } = {}) {
  const element = $(target);
  const clean = (points || [])
    .map((point) => ({ x: point.date || point.captured_at, y: point[valueKey] }))
    .filter((point) => point.x && point.y != null && Number.isFinite(Number(point.y)));
  if (!clean.length) {
    element.innerHTML = '<div class="chart-empty">Not enough history yet.</div>';
    return;
  }
  const width = 720;
  const height = 190;
  const left = 42;
  const right = 12;
  const top = 14;
  const bottom = 28;
  const values = clean.map((point) => Number(point.y));
  const min = Math.min(0, ...values);
  const max = Math.max(...values, 1);
  const span = Math.max(1, max - min);
  const x = (index) => left + (clean.length === 1 ? 0 : index * (width - left - right) / (clean.length - 1));
  const y = (value) => top + (max - value) * (height - top - bottom) / span;
  const coords = clean.map((point, index) => x(index).toFixed(1) + "," + y(Number(point.y)).toFixed(1)).join(" ");
  const first = clean[0];
  const last = clean[clean.length - 1];
  const formatValue = (value) => moneyValues ? money(value, currency) : String(Math.round(value));
  element.innerHTML =
    '<svg viewBox="0 0 ' + width + " " + height + '" role="img">'
    + '<line class="chart-grid" x1="' + left + '" y1="' + y(max) + '" x2="' + (width - right) + '" y2="' + y(max) + '"></line>'
    + '<line class="chart-grid" x1="' + left + '" y1="' + y(min) + '" x2="' + (width - right) + '" y2="' + y(min) + '"></line>'
    + '<polyline class="chart-line" points="' + coords + '"></polyline>'
    + '<text class="chart-label" x="2" y="' + (y(max) + 3) + '">' + esc(formatValue(max)) + "</text>"
    + '<text class="chart-label" x="2" y="' + (y(min) + 3) + '">' + esc(formatValue(min)) + "</text>"
    + '<text class="chart-label" x="' + left + '" y="' + (height - 6) + '">' + esc(String(first.x).slice(0, 10)) + "</text>"
    + '<text class="chart-label" text-anchor="end" x="' + (width - right) + '" y="' + (height - 6) + '">' + esc(String(last.x).slice(0, 10)) + "</text>"
    + "</svg>";
}

function analyticsBars(target, rows, labelKey, countKey, labelMap = {}) {
  const element = $(target);
  const max = Math.max(1, ...rows.map((row) => Number(row[countKey] || 0)));
  element.innerHTML = rows.length
    ? rows.map((row) => {
      const value = Number(row[countKey] || 0);
      const label = labelMap[row[labelKey]] || row[labelKey];
      const width = Math.round(value * 100 / max);
      return '<div class="analytics-bar-row"><div class="analytics-bar-label"><span>'
        + esc(label) + '</span><strong>' + esc(value) + '</strong></div>'
        + '<div class="analytics-bar-track"><span style="width:' + width + '%"></span></div></div>';
    }).join("")
    : '<div class="chart-empty">No data yet.</div>';
}

function renderVintedBehavior(data) {
  renderListingRecommendations(data.recommendations || []);
  const summary = data.summary || {};
  const strategy = data.strategy || {};
  const analyticsCurrency = data.currency || "EUR";
  $("#vinted-coverage").textContent =
    (summary.tracked_active_listings || 0) + " of " + (summary.active_listings || 0)
    + " active listings have snapshot history · "
    + (summary.actual_age_count || 0) + " have a posting age";

  $("#vinted-metrics").innerHTML =
    metric("Views gained", summary.views_gained || 0, data.period_label || data.days + " days")
    + metric("Favourites gained", summary.favourites_gained || 0, data.period_label || data.days + " days")
    + metric("Favourites / 100 views",
      summary.favourites_per_100_views == null ? "—" : summary.favourites_per_100_views,
      "Across observed listings")
    + metric("Followers · now",
      data.profile?.followers == null ? "—" : data.profile.followers,
      "Current snapshot, not a period total");

  $("#vinted-thresholds").textContent =
    "Segments use workspace thresholds: momentum = at least "
    + (strategy.momentum_favourites_7d ?? "—") + " new favourites in 7 days; "
    + "high-interest stale = at least " + (strategy.stale_days ?? "—") + " days old and "
    + (strategy.high_favourites ?? "—") + "+ favourites; low-interest stale = at least "
    + (strategy.very_stale_days ?? "—") + " days old and at most "
    + (strategy.low_favourites ?? "—") + " favourite(s).";

  analyticsBars("#vinted-age-bars", data.age_buckets || [], "label", "count");
  analyticsBars(
    "#vinted-segment-bars",
    data.segments || [],
    "segment",
    "count",
    {
      momentum: "Momentum",
      high_interest_stale: "High-interest stale",
      low_interest_stale: "Low-interest stale",
      steady: "Steady",
    },
  );

  const categories = data.categories || [];
  $("#vinted-categories").innerHTML = categories.length
    ? '<table><thead><tr><th>Category</th><th>Active listings</th><th>Views gained</th><th>Favourites gained</th><th>Favourites / 100 views</th><th>Linked sales</th></tr></thead><tbody>'
      + categories.map(row =>
        '<tr><td>' + esc(row.category) + '</td><td>' + esc(row.active_listings)
        + '</td><td>' + esc(row.views_gain)
        + '</td><td>' + esc(row.favourites_gain)
        + '</td><td>' + esc(row.favourites_per_100_views == null ? "—" : row.favourites_per_100_views)
        + '</td><td>' + esc(row.linked_sales) + '</td></tr>'
      ).join("") + '</tbody></table>'
    : '<div class="empty">No Vinted category history yet.</div>';

  const soldRows = data.sold_stock || [];
  $("#vinted-sold-stock").innerHTML = soldRows.length
    ? '<table><thead><tr><th>Item</th><th>Category</th><th>Listed</th><th>Sold</th><th>Days online</th><th>Sale price</th><th>Order</th></tr></thead><tbody>'
      + soldRows.map(row => {
        const title = row.url
          ? '<a href="' + esc(row.url) + '" target="_blank" rel="noreferrer">' + esc(row.title) + '</a>'
          : esc(row.title);
        const soldAt = row.sold_at_source === "order" ? row.sold_at : null;
        const daysOnline = soldAt ? row.days_online : null;
        return '<tr><td><div class="title">' + title + '</div></td>'
          + '<td>' + esc(row.category) + '</td>'
          + '<td data-sort-value="' + esc(row.listed_at ? new Date(row.listed_at).getTime() : "") + '">'
          + (row.listed_at ? esc(when(row.listed_at)) : "—") + '</td>'
          + '<td data-sort-value="' + esc(soldAt ? new Date(soldAt).getTime() : "") + '">'
          + (soldAt ? esc(when(soldAt)) : "—") + '</td>'
          + '<td data-sort-value="' + esc(daysOnline == null ? "" : daysOnline) + '">'
          + (daysOnline == null ? "—" : esc(daysOnline) + " d") + '</td>'
          + '<td data-sort-value="' + esc(row.sale_total_cents == null ? "" : row.sale_total_cents) + '">'
          + money(row.sale_total_cents, row.currency) + '</td>'
          + '<td>' + esc(row.external_order_id || "—") + '</td></tr>';
      }).join("") + '</tbody></table>'
    : '<div class="empty">No linked Vinted sales in this period.</div>';

  const rows = data.listings || [];
  const segmentLabel = {
    momentum: "Momentum",
    high_interest_stale: "High-interest stale",
    low_interest_stale: "Low-interest stale",
    steady: "Steady",
  };
  $("#vinted-efficiency").innerHTML = rows.length
    ? '<table><thead><tr><th>Listing</th><th>Age</th><th>Views</th><th>Views +' + esc(data.period_label || data.days + " days") + '</th><th>Favs</th><th>Favs +' + esc(data.period_label || data.days + " days") + '</th><th>Fav / 100 views</th><th>Views/day</th><th>Price changes</th><th>Signal (7d)</th></tr></thead><tbody>'
      + rows.map((row) => {
        const title = row.url
          ? '<a href="' + esc(row.url) + '" target="_blank" rel="noreferrer">' + esc(row.title) + "</a>"
          : esc(row.title);
        return '<tr class="analytics-listing" data-id="' + esc(row.listing_id) + '"><td><div class="title">'
          + title + '</div><div class="sub">' + esc(row.category) + " · "
          + money(row.price_cents, row.currency) + "</div></td><td>"
          + (row.age_days == null ? "—" : (row.age_days_approximate ? "≈ " : "") + esc(row.age_days) + " d")
          + "</td><td>"
          + esc(row.views) + '</td><td class="gain">+' + esc(row.views_gain_window)
          + "</td><td>" + esc(row.favourites) + '</td><td class="gain">+' + esc(row.favourites_gain_window)
          + "</td><td>" + esc(row.favourites_per_100_views == null ? "—" : row.favourites_per_100_views)
          + "</td><td>" + esc(row.views_per_day) + "</td><td>" + esc(row.price_changes_window ?? row.price_changes_30d)
          + '</td><td><span class="signal ' + esc(row.segment) + '">'
          + esc(segmentLabel[row.segment] || row.segment) + "</span></td></tr>";
      }).join("")
      + "</tbody></table>"
    : '<div class="empty">No active Vinted listing history yet.</div>';
}


function monthlySalesSeries(history) {
  // Complete months and partial boundary months, using the server's UTC bounds.
  const start = new Date(history?.period_start);
  const end = new Date(history?.period_end);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())
      || start > end) return [];
  const firstMonth = start.getUTCFullYear() * 12 + start.getUTCMonth();
  const lastMonth = end.getUTCFullYear() * 12 + end.getUTCMonth();
  if (lastMonth - firstMonth > 24) return [];
  const monthly = [], byKey = new Map();
  const dateLabel = new Intl.DateTimeFormat(undefined,{
    month:"short",year:"2-digit",timeZone:"UTC",
  });
  for(let m=firstMonth;m<=lastMonth;m++) {
    const day=new Date(Date.UTC(Math.floor(m/12),m%12,1));
    const nextMonth=new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth()+1,1));
    const key=day.toISOString().slice(0,7);
    const row={month:key,label:dateLabel.format(day),sales:0,revenue_cents:0,
      cumulative_sales:0,cumulative_revenue_cents:0,
      partial:(m===firstMonth && start.getTime()>day.getTime())
        ||(m===lastMonth && end.getTime()<nextMonth.getTime()-1)};
    monthly.push(row);
    byKey.set(key,row);
  }
  const startDay=history.period_start.slice(0,10);
  const endDay=history.period_end.slice(0,10);
  for(const row of history.daily || []) {
    const day=String(row.date || "");
    if(day<startDay || day>endDay)continue;
    const target=byKey.get(day.slice(0,7));
    if(!target)continue;
    target.sales+=Math.max(0,Number(row.sales || 0));
    target.revenue_cents+=Number(row.revenue_cents || 0);
  }
  let orders=0,revenue=0;
  for(const row of monthly) {
    orders+=row.sales;
    revenue+=row.revenue_cents;
    row.cumulative_sales=orders;
    row.cumulative_revenue_cents=revenue;
  }
  return monthly;
}

function salesTrendChart(target,months,key,{currency="EUR",moneyValues=false,cumulative=false}={}) {
  const node=$(target);
  if(!months.length) {
    node.innerHTML='<div class="chart-empty">No period history available.</div>';
    return;
  }
  const width=740,height=260,left=76,right=18,top=22,bottom=50;
  const plotWidth=width-left-right,plotHeight=height-top-bottom;
  const values=months.map(m=>Number(m[key] || 0));
  const max=Math.max(1,...values),min=Math.min(0,...values);
  const range=Math.max(1,max-min);
  const y=v=>top+(max-v)/range*plotHeight;
  const x=i=>left+(i+0.5)*plotWidth/months.length;
  const label=v=>moneyValues?money(v,currency):String(v);
  const formatTick=v=>moneyValues?money(Math.round(v),currency):String(Math.round(v));
  let guides="";
  for(let tick=0;tick<=4;tick++) {
    const value=min+(max-min)*tick/4,yy=y(value);
    guides+='<line x1="'+left+'" x2="'+(width-right)+'" y1="'+yy+'" y2="'+yy
      +'" class="analytics-chart-gridline"></line>';
    guides+='<text class="analytics-chart-tick" x="'+(left-10)+'" y="'+(yy+4)
      +'" text-anchor="end">'+esc(formatTick(value))+'</text>';
  }
  const monthsLabels=months.map((m,i)=>
    '<text class="analytics-chart-month" x="'+x(i)+'" y="'+(height-19)
      +'" text-anchor="middle">'+esc(m.label)+'</text>').join("");
  let marks="";
  if(cumulative) {
    const points=[[left,y(0)],...months.map((m,i)=>[x(i),y(Number(m[key] || 0))])];
    marks='<path class="analytics-trend-line" d="'+points.map((pt,i)=>
      (i?"L":"M")+pt[0].toFixed(1)+" "+pt[1].toFixed(1)).join(" ")+'"></path>'
      +months.map((m,i)=>
        '<circle class="analytics-trend-point" cx="'+x(i).toFixed(1)
        +'" cy="'+y(Number(m[key] || 0)).toFixed(1)+'" r="5"><title>'
        +esc(m.label+": "+label(Number(m[key] || 0)))+'</title></circle>').join("");
  } else {
    const barWidth=Math.min(56,plotWidth/months.length*.64);
    marks=months.map((m,i)=>{
      const value=Number(m[key] || 0),heightBar=Math.abs(y(value)-y(0));
      return '<rect class="analytics-trend-bar" x="'+(x(i)-barWidth/2).toFixed(1)
        +'" y="'+Math.min(y(value),y(0)).toFixed(1)
        +'" width="'+barWidth.toFixed(1)
        +'" height="'+heightBar.toFixed(1)+'" rx="3"><title>'
        +esc(m.label+": "+label(value))+'</title></rect>';
    }).join("");
  }
  node.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" preserveAspectRatio="xMidYMid meet"'
    +' role="img" aria-label="'+esc((cumulative?"Cumulative ":"Monthly ")
      +(moneyValues?"revenue":"completed orders"))+'">'
    +guides+marks+monthsLabels+'</svg>';
}

function renderSalesTrends(history,summary) {
  const months=monthlySalesSeries(history);
  const totals=summary?.sales_period_totals || [];
  const currency=totals.length===1?totals[0].currency:(summary?.currency || "EUR");
  const singleCurrency=totals.length<=1;
  salesTrendChart("#analytics-monthly-sales-chart",months,"sales");
  salesTrendChart("#analytics-cumulative-sales-chart",months,"cumulative_sales",{cumulative:true});
  if(singleCurrency) {
    salesTrendChart("#analytics-monthly-revenue-chart",months,"revenue_cents",{currency,moneyValues:true});
    salesTrendChart("#analytics-cumulative-revenue-chart",months,"cumulative_revenue_cents",
      {currency,moneyValues:true,cumulative:true});
  } else {
    // Do not sum dissimilar currencies. Orders remain comparable.
    for(const id of ["#analytics-monthly-revenue-chart","#analytics-cumulative-revenue-chart"])
      $(id).innerHTML='<div class="chart-empty">Revenue chart unavailable: more than one currency in this period.</div>';
  }
  const displayRevenue=value=>singleCurrency?money(value,currency):"Multiple currencies";
  $("#analytics-monthly-table").innerHTML=months.length
    ?'<table><thead><tr><th>Month</th><th>Completed orders</th><th>Revenue</th>'
      +'<th>Cumulative orders</th><th>Cumulative revenue</th></tr></thead><tbody>'
      +months.map(m=>'<tr><th scope="row">'+esc(m.label)
        +(m.partial?'<span class="sub">Partial month</span>':'')+'</th>'
        +'<td>'+esc(m.sales)+'</td><td>'+esc(displayRevenue(m.revenue_cents))+'</td>'
        +'<td>'+esc(m.cumulative_sales)+'</td>'
        +'<td>'+esc(displayRevenue(m.cumulative_revenue_cents))+'</td></tr>').join("")
      +'</tbody></table>'
    :'<div class="empty">No monthly history available.</div>';
  const known=Number(summary?.sales_period_revenue_known_count ?? 0);
  const sold=Number(summary?.sales_period_count ?? 0);
  const note=sold && known<sold
    ?(sold-known)+' completed orders have no recorded selling price. Revenue shows known amounts only.'
    :"First and last months may be partial; charts reflect the selected reporting period.";
  for(const id of ["#analytics-monthly-revenue-chart","#analytics-cumulative-revenue-chart"])
    $(id).insertAdjacentHTML("beforeend",'<p class="muted analytics-chart-note">'+esc(note)+'</p>');
}

let analyticsLoadSequence = 0;
async function loadListingReview(){
  const data=await api("/api/app/analytics/vinted?period=90");
  renderListingRecommendations(data.recommendations||[]);
}
async function analytics() {
   const period=$("#analytics-days").value || "90";
  const requestId=++analyticsLoadSequence;
  const isCurrent=()=>requestId===analyticsLoadSequence
    && $("#analytics-days").value===period;
  const revenueTask=showRevenueSummary("#analytics-revenue-metrics",{period,isCurrent});
  const reportTasks=Promise.allSettled([
    api("/api/app/analytics/history?period=" + encodeURIComponent(period)),
    api("/api/app/analytics/vinted?period=" + encodeURIComponent(period)),
  ]);
  $("#analytics-metrics").innerHTML="";
  const summary=await revenueTask;
  if(!isCurrent())return;
  if(summary) {
    const complete=summary.sales_period_economics_complete===true;
    const estimated=Number(summary.sales_period_estimated_count || 0)>0
      || Number(summary.sales_period_unknown_quantity_count || 0)>0;
    const prefix=estimated?"Estimated ":"";
    $("#analytics-metrics").innerHTML=
      metric(prefix+"Gross profit · "+summary.period_label,
        complete && summary.sales_period_costed_count
          ?money(summary.sales_period_gross_profit_cents,summary.currency):"—",
        complete?"Sales minus acquisition costs; before fees":"Unavailable until historical costs are completed in Sales")
      +metric(prefix+"Gross margin · "+summary.period_label,
        complete && summary.sales_period_gross_margin_pct!=null
          ?summary.sales_period_gross_margin_pct+"%":"—",
        complete && summary.sales_period_roi_pct!=null
          ?"ROI "+summary.sales_period_roi_pct+"%":"Sales records need attention");
    $("#analytics-inventory-snapshot").innerHTML=
      metric("Active stock · now",Number(summary.active_inventory || 0))
      +metric("Active listings · now",Number(summary.active_listings || 0))
      +metric("Asking value · now",
        Number(summary.priced_inventory_count || 0)
          ?money(summary.inventory_ask_cents,summary.currency):"—",
        "Current listed asking prices, not historical revenue");
  } else {
    $("#analytics-metrics").innerHTML="";
    $("#analytics-inventory-snapshot").innerHTML='<p class="muted">Current inventory unavailable.</p>';
  }

  const [historyResult,vintedResult]=await reportTasks;
  if(!isCurrent())return;
  if(vintedResult.status==="fulfilled") {
    vintedResult.value.period_label=summary?.period_label || period;
    vintedResult.value.profile={followers:summary?.followers};
    renderVintedBehavior(vintedResult.value);
    const m=vintedResult.value.summary || {};
    $("#analytics-inventory-snapshot").insertAdjacentHTML("beforeend",
      metric("Median listing age · now",
        m.median_active_age_days==null?"—":m.median_active_age_days+" days",
        "Based on active listings with Vinted age data")
      +metric("Price changes · "+(summary?.period_label || period),
        m.price_changes_window ?? m.price_changes_30d ?? 0));
  } else {
    $("#vinted-metrics").innerHTML='<div class="empty">Vinted engagement unavailable.</div>';
    $("#vinted-coverage").textContent="";
    $("#vinted-thresholds").textContent="Vinted history unavailable.";
    renderListingRecommendations([]);
    ["#vinted-categories","#vinted-efficiency","#vinted-sold-stock",
      "#vinted-age-bars","#vinted-segment-bars"].forEach(target=>{
      $(target).innerHTML='<div class="empty">Vinted report unavailable.</div>';
    });
  }
  if(historyResult.status!=="fulfilled") {
    ["#views-chart","#favourites-chart","#followers-chart",
      "#analytics-monthly-sales-chart","#analytics-monthly-revenue-chart",
      "#analytics-cumulative-sales-chart","#analytics-cumulative-revenue-chart"
    ].forEach(target=>{
      $(target).innerHTML='<div class="chart-empty">History unavailable.</div>';
    });
    $("#analytics-monthly-table").innerHTML='<div class="empty">Monthly sales unavailable.</div>';
    $("#analytics-listings").innerHTML='<div class="empty">Listing history unavailable.</div>';
    return;
  }
  const history=historyResult.value;
  renderSalesTrends(history,summary);
  globalThis.ResellerTools?.markAnalyticsLoaded();
  seriesChart("#views-chart",history.daily,"views_gained");
  seriesChart("#favourites-chart",history.daily,"favourites_gained");
  seriesChart("#followers-chart",history.followers,"followers");

  $("#analytics-listings").innerHTML=history.top_listings.length
    ?'<table><thead><tr><th>Listing</th><th>Views</th><th>Views gained</th><th>Favourites</th><th>Favourites gained</th><th>Status</th></tr></thead><tbody>'
      +history.top_listings.map(row=>
        '<tr class="analytics-listing" data-id="'+row.listing_id+'"><td><div class="title">'
        +esc(row.title)+'</div></td><td>'+esc(row.views==null?"—":row.views)
        +'</td><td class="gain">+'+esc(row.views_gain_period || 0)
        +'</td><td>'+esc(row.favourites==null?"—":row.favourites)
        +'</td><td class="gain">+'+esc(row.favourites_gain_period || 0)
        +'</td><td>'+esc(row.status)+'</td></tr>'
      ).join("")+'</tbody></table>'
    :'<div class="empty">No Vinted listing history yet.</div>';
  $$(".analytics-listing").forEach(row=>{
    row.onclick=async()=>{await selectView("listings",{tab:"review"});await loadListingHistory(row.dataset.id);};
  });
}

$("#analytics-days").onchange = () => analytics().catch((error) => flash(error.message, true));
$("#analytics-edit-sale-costs").onclick = async () => {
  await selectView("finance",{tab:"costs"});
  $("#sale-cost-backfill-card").scrollIntoView({behavior:"smooth",block:"start"});
};

let reviewRows = [], reviewListingId = null, reviewHistorySequence = 0;
function renderListingRecommendations(rows) {
  const target = $("#listing-recommendations");
  if (!target) return;
  if (rows) {
    reviewRows = rows;
    const category = $("#review-category"), selected = category.value;
    category.innerHTML = '<option value="">All categories</option>' + [...new Set(rows.map(r => r.category))].sort().map(c => '<option value="'+esc(c)+'">'+esc(c)+'</option>').join("");
    category.value = selected;
    if (category.selectedIndex < 0) category.selectedIndex = 0;
  }
  const category = $("#review-category").value, signal = $("#review-signal").value;
  const search = $("#review-search").value.toLowerCase();
  const filtered = reviewRows.filter(r => (!category || r.category === category)
    && (!search || r.title.toLowerCase().includes(search))
    && (!signal || (signal === "action" ? r.recommendation.priority > 0 : r.recommendation.kind === signal)));
  target.innerHTML = filtered.length ? '<table><thead><tr><th>Listing</th><th>Age</th><th>Views / favourites</th><th>Recommendation</th><th>Asking price</th><th>Review price</th><th>History</th></tr></thead><tbody>'
    + filtered.map(r => '<tr><td>'+esc(r.title)+'<div class="sub">'+esc(r.category)+'</div></td><td>'+esc(r.age_days ?? "—")+'</td><td>'+esc(r.recommendation.views_known ? r.views : "—")+' / '+esc(r.recommendation.favourites_known ? r.favourites : "—")+'</td><td><strong>'+esc(r.recommendation.label)+'</strong><div class="sub">'+esc(r.recommendation.reason)+'</div></td><td>'+money(r.price_cents,r.currency)+'</td><td>'+money(r.recommendation.suggested_price_cents,r.currency)+(r.recommendation.minimum_price_cents!=null?'<div class="sub">Floor '+money(r.recommendation.minimum_price_cents,r.currency)+'</div>':'')+(r.recommendation.sold_comparables?.count?'<div class="sub">Sold median '+money(r.recommendation.sold_comparables.median_cents,r.currency)+' ('+esc(r.recommendation.sold_comparables.count)+')</div>':'')+'</td><td><button class="btn" type="button" data-review-history="'+esc(r.listing_id)+'">Review</button></td></tr>').join("")
    + '</tbody></table>' : '<div class="empty">No matching listings.</div>';
}
document.addEventListener("input", e => {
  if (["review-category","review-signal","review-search"].includes(e.target.id)) renderListingRecommendations();
});
document.addEventListener("click", e => {
  const button = e.target.closest("[data-review-history]");
  if (button) loadListingHistory(button.dataset.reviewHistory);
});
document.addEventListener("submit", async e => {
  if (e.target.id !== "listing-intervention-form") return;
  e.preventDefault();
  const id = reviewListingId;
  if (!id) return;
  const form = e.target, values = new FormData(form), button = form.querySelector("button");
  button.disabled = true;
  try {
    await api("/api/app/listings/"+encodeURIComponent(id)+"/interventions", {method:"POST",body:JSON.stringify({
      kind:values.get("kind"), note:values.get("note") || null,
      happened_at:values.get("happened_at") ? new Date(values.get("happened_at")).toISOString() : null,
      price_cents:values.get("price") === "" ? null : Math.round(Number(values.get("price"))*100)
    })});
    if (reviewListingId === id) { form.reset(); await loadListingHistory(id); }
    flash("Change recorded locally.");
  } catch(error) { flash(error.message,true); }
  finally {button.disabled=false;}
});
function renderListingChanges(data) {
  const target = $("#listing-change-history");
  if (!target) return;
  const rate = value => value == null ? "—" : String(value);
  target.innerHTML = (data.changes || []).length ? '<table><thead><tr><th>When</th><th>Change</th><th>Source / note</th><th>Views/day before → after</th><th>Net favourites/day before → after</th><th>Evidence</th></tr></thead><tbody>'
    + data.changes.map(c => {
      const m=c.comparison || {}, overlap=m.overlapping_changes;
      return '<tr><td>'+esc(when(c.happened_at))+'</td><td>'+esc(c.kind)
        +(c.after_price_cents != null ? '<div class="sub">'+(c.before_price_cents != null ? money(c.before_price_cents,data.listing.currency)+' → ' : '')+money(c.after_price_cents,data.listing.currency)+'</div>' : '')
        +'</td><td>'+esc(c.source)+(c.note?'<div class="sub">'+esc(c.note)+'</div>':'')+'</td><td>'+esc(rate(m.views_before_per_day)+' → '+rate(m.views_after_per_day))+'</td><td>'+esc(rate(m.favourites_before_per_day)+' → '+rate(m.favourites_after_per_day))+'</td><td>'+esc(overlap ? "Overlapping changes" : m.views_before_per_day == null || m.views_after_per_day == null ? "Limited observations" : "Observed association only")+'</td></tr>';
    }).join("")+'</tbody></table>' : '<div class="empty">No observed or recorded changes yet.</div>';
}
async function loadListingHistory(listingId) {
  try {
    const request = ++reviewHistorySequence, workspace = state.me?.workspace?.id;
    const data = await api("/api/app/listings/" + listingId + "/history?days=365");
    if (request !== reviewHistorySequence || workspace !== state.me?.workspace?.id) return;
    reviewListingId = listingId;
    renderListingChanges(data);
    $("#listing-history-title").textContent = data.listing.title;
    const link = $("#listing-history-link");
    if (data.listing.url) {
      link.href = data.listing.url;
      link.classList.remove("hidden");
    } else {
      link.classList.add("hidden");
    }
    const points = data.history.map((row) => ({
      captured_at: row.captured_at,
      views: row.views,
      favourites: row.favourites,
      price_cents: row.price_cents,
    }));
    if ($("#listing-price-chart")) seriesChart("#listing-price-chart", points, "price_cents", {moneyValues:true,currency:data.listing.currency || "EUR"});
    seriesChart("#listing-views-chart", points, "views");
    seriesChart("#listing-favourites-chart", points, "favourites");
    $("#listing-history-card").classList.remove("hidden");
    $("#listing-history-card").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    flash(error.message, true);
  }
}

async function imports() {
  const data = await api("/api/app/mappings?direction=import");
  state.mappings = data.presets || [];
  $("#mapping-preset").innerHTML = '<option value="">Automatic mapping</option>'
    + state.mappings.map((row) =>
      '<option value="' + row.id + '">' + esc(row.name) + " (" + esc(row.file_type) + ")</option>"
    ).join("");
}

$("#mapping-preset").onchange = () => {
  const preset = state.mappings.find((row) => row.id === $("#mapping-preset").value);
  state.mapping = preset ? Object.assign({}, preset.mapping || {}) : {};
  if (preset?.options?.full_snapshot != null) {
    $("#full-snapshot").checked = Boolean(preset.options.full_snapshot);
  }
  if (preset?.options?.default_category) {
    $("#import-default-category").value = preset.options.default_category;
  }
};

$("#preview-import").onclick = async () => {
  const file = $("#import-file").files[0];
  if (!file) return flash("Choose a file first.", true);
  const same = state.file && state.file.name === file.name && state.file.size === file.size;
  state.file = file;
  const form = new FormData();
  form.append("file", file);
  form.append("mapping_json", same && Object.keys(state.mapping).length ? JSON.stringify(state.mapping) : JSON.stringify(state.mapping || {}));
  form.append("full_snapshot", $("#full-snapshot").checked ? "true" : "false");
  form.append("default_category", $("#import-default-category").value);
  try {
    const data = await api("/api/app/import/preview", { method: "POST", body: form });
    if (!Object.keys(state.mapping).length) state.mapping = Object.assign({}, data.suggested_mapping);
    renderMapping(data);
    renderPreview(data);
    $("#mapping").classList.remove("hidden");
    $("#preview").classList.remove("hidden");
    $("#import-status").textContent = data.mapping_required
      ? "Map SKU and title, then click Preview again."
      : "Previewed " + data.rows + " rows from " + file.name;
  } catch (error) {
    flash(error.message, true);
  }
};

function renderMapping(data) {
  $("#mapping-grid").innerHTML = data.headers.map((header) =>
    '<div class="map-row"><strong>' + esc(header) + '</strong><span>→</span><select data-h="'
    + esc(header) + '">' + importFields.map((field) =>
      '<option value="' + field + '" ' + (state.mapping[header] === field ? "selected" : "") + ">"
      + (field || "Ignore") + "</option>"
    ).join("") + "</select></div>"
  ).join("");
  $$("#mapping-grid select").forEach((select) => {
    select.onchange = () => {
      if (select.value) state.mapping[select.dataset.h] = select.value;
      else delete state.mapping[select.dataset.h];
      $("#apply-import").disabled = true;
      $("#import-status").textContent = "Mapping changed - click Preview again before applying.";
    };
  });
}

function renderPreview(data) {
  const counts = data.counts || {};
  const reviewCount = (data.preview || []).filter((row) => (row.potential_duplicates || []).length).length;
  const rows = data.preview || [];
  const rowTable = rows.length
    ? '<div class="table-wrap"><table><thead><tr><th>Row</th><th>Action</th><th>SKU</th><th>Title</th><th>Review</th></tr></thead><tbody>'
      + rows.map((row) => {
        const duplicateText = (row.potential_duplicates || []).map((candidate) =>
          "Possible existing item: " + candidate.sku + " · " + candidate.title
        );
        const notes = [...(row.errors || []), ...duplicateText];
        return "<tr><td>" + esc(row.row) + "</td><td>" + esc(row.action)
          + "</td><td>" + esc(row.sku || "—") + "</td><td>" + esc(row.title || "—")
          + "</td><td>" + (notes.length ? notes.map(esc).join("<br>") : "—") + "</td></tr>";
      }).join("")
      + "</tbody></table></div>"
    : "";
  const missing = (data.missing_existing || []).length
    ? '<div class="import-warning"><strong>Would archive:</strong> '
      + data.missing_existing.map((row) => esc(row.sku + " · " + row.title)).join(", ")
      + ((data.missing_existing_count || 0) > data.missing_existing.length ? " …" : "")
      + "</div>"
    : "";
  $("#preview").innerHTML =
    '<div class="card-head"><h2>Preview - nothing written yet</h2></div><div class="preview-stats">'
    + "<span>" + (counts.new || 0) + " new</span>"
    + "<span>" + (counts.update || 0) + " updates</span>"
    + "<span>" + (counts.unchanged || 0) + " unchanged</span>"
    + "<span>" + (counts.conflict || 0) + " conflicts</span>"
    + "<span>" + reviewCount + " need duplicate review</span>"
    + "<span>" + (data.missing_existing_count || 0) + " would archive</span></div>"
    + (reviewCount ? '<p class="muted">Potential duplicates are not auto-merged. Importing creates separate master records; reconcile them explicitly afterwards.</p>' : "")
    + missing + rowTable;
  $("#apply-import").disabled = !data.can_apply;
}

$("#apply-import").onclick = async () => {
  if (!state.file) return;
  const form = new FormData();
  form.append("file", state.file);
  form.append("mapping_json", JSON.stringify(state.mapping));
  form.append("full_snapshot", $("#full-snapshot").checked ? "true" : "false");
  form.append("default_category", $("#import-default-category").value);
  form.append("preset_name", $("#preset-name").value.trim());
  try {
    const result = await api("/api/app/import/apply", { method: "POST", body: form });
    flash("Import applied: " + result.created + " new, " + result.updated + " updated, " + result.archived + " archived.");
    $("#mapping").classList.add("hidden");
    $("#preview").classList.add("hidden");
    await imports();
  } catch (error) {
    flash(error.message, true);
  }
};

function exportInventory(format) {
  const params = new URLSearchParams({ format });
  const status = $("#export-status").value;
  const channel = $("#export-channel").value;
  if (status) params.set("status", status);
  if (channel) params.set("channel", channel);
  window.location.href = "/api/app/export?" + params.toString();
}

$("#inventory-check-relations").onclick = inspectInventoryRelationships;
$("#export-csv").onclick = () => exportInventory("csv");
$("#export-xlsx").onclick = () => exportInventory("xlsx");


function marketplaceRuntimeDetails(market, definitions) {
  if (!market) return "";
  const runtime = market.runtime || {};
  const operations = definitions.operations || [];
  const statusText = runtime.credential_ready ? "Credentials present" : "Not ready to connect";
  const recent = runtime.last_run;
  const recentText = recent
    ? (recent.status || "unknown") + " (" + esc(recent.type || "sync") + ") · " + esc(when(recent.started_at))
    : "No recorded runs";
  const rows = operations.map((operation) => {
    const value = market.operations?.[operation.key] || {status:"missing"};
    const info = value.note ? '<div class="sub">' + esc(value.note) + '</div>' : "";
    const evidence = value.evidence
      ? '<div class="sub">Code: ' + esc(value.evidence) + '</div>'
      : "";
    return '<tr><th scope="row">' + esc(operation.label) + '</th>'
      + '<td><span class="market-status market-status-' + esc(value.status) + '">'
      + esc(value.status.replaceAll("_", " ")) + '</span></td>'
      + '<td>' + esc(operation.acceptance) + info + evidence + '</td></tr>';
  }).join("");
  return '<div class="market-development-detail-heading"><h3>' + esc(market.display_name) + ' · technical implementation</h3>'
    + '<button class="btn marketplace-open-connection" data-c="' + esc(market.channel) + '" type="button">Go to connection controls</button></div>'
    + '<div class="market-runtime">'
    + '<span><strong>Account:</strong> ' + esc(statusText) + '</span>'
    + '<span><strong>Last successful sync:</strong> ' + esc(runtime.last_successful_sync_at ? when(runtime.last_successful_sync_at) : "none") + '</span>'
    + '<span><strong>Latest run:</strong> ' + recentText + '</span>'
    + '<span><strong>Listings:</strong> ' + Number(runtime.listing_count || 0) + '</span>'
    + '<span><strong>Master references:</strong> ' + Number(runtime.master_references || 0) + '</span>'
    + '<span><strong>Unlinked listings:</strong> ' + Number(runtime.unlinked_listings || 0) + '</span>'
    + '<span><strong>Provisional stock references:</strong> ' + Number(runtime.import_placeholders || 0) + '</span>'
    + '<span><strong>Seller sales:</strong> ' + Number(runtime.seller_sales || 0) + '</span>'
    + '<span><strong>Sales without master:</strong> ' + Number(runtime.sales_unlinked_to_master || 0) + '</span>'
    + '</div>'
    + '<p class="muted">References do not prove two marketplace listings describe the same physical copy. Provisional counts cover newly imported placeholders; older imports may lack this marker.</p>'
    + '<div class="market-matrix-scroll"><table class="market-matrix market-details-table"><thead>'
    + '<tr><th>Operation</th><th>Code status</th><th>Acceptance criteria, caveats and evidence</th></tr>'
    + '</thead><tbody>' + rows + '</tbody></table></div>';
}

function renderMarketplaceDevelopment(definitions) {
  const root = $("#marketplace-development");
  if (!root) return;
  const markets = (definitions?.channels || []).filter(row => row.channel !== "biblio");
  if (!markets.length) {
    root.textContent = "No marketplace audit is available.";
    return;
  }
  const ops = definitions.operations || [];
  const legend = Object.entries(definitions.statuses || {}).map(([status, label]) =>
    '<span class="market-status market-status-' + esc(status) + '" title="' + esc(label) + '">'
    + esc(status.replaceAll("_", " ")) + '</span>'
  ).join("");
  const rows = markets.map((market) => {
    const configured = market.runtime?.credential_ready ? "Connected/configured" : "Not ready";
    const statuses = ops.map((operation) => {
      const value = market.operations?.[operation.key] || { status: "missing" };
      return '<td><span class="market-status market-status-' + esc(value.status)
        + '" title="' + esc(operation.label + ": " + value.status + (value.note ? " - " + value.note : "")) + '">'
        + esc(value.status) + '</span></td>';
    }).join("");
    return '<tr><th scope="row"><button type="button" class="market-select'
      + (market.channel === state.marketplaceSelected ? ' active' : '')
      + '" data-market-channel="' + esc(market.channel) + '">' + esc(market.display_name)
      + '</button><span class="sub">' + esc(configured) + '</span></th>' + statuses + '</tr>';
  }).join("");
  const headers = ops.map(op => '<th title="' + esc(op.acceptance) + '">' + esc(op.label) + '</th>').join("");
  root.innerHTML = '<p class="muted">Code coverage only. A successful job does not establish that a marketplace published the result.</p>'
    + '<div class="market-status-legend">' + legend + '</div>'
    + '<div class="market-matrix-scroll"><table class="market-matrix">'
    + '<thead><tr><th>Marketplace</th>' + headers + '</tr></thead>'
    + '<tbody>' + rows + '</tbody></table></div>'
    + '<div id="marketplace-detail" class="marketplace-detail"></div>'
    + '<details class="market-relations"><summary>Shared relationship rules</summary><ul>'
    + (definitions.relations || []).map(rel => '<li><strong>' + esc(rel.key) + ':</strong> ' + esc(rel.rule) + '</li>').join("")
    + '</ul></details>';
  if (!markets.some(row => row.channel === state.marketplaceSelected)) {
    state.marketplaceSelected = markets[0].channel;
  }
  function showSelected() {
    const selected = markets.find(row => row.channel === state.marketplaceSelected);
    $("#marketplace-detail").innerHTML = marketplaceRuntimeDetails(selected, definitions);
    const jump = $(".marketplace-open-connection");
    if (jump) jump.onclick = () => selectView("connector-" + selected.channel);
    $$(".market-select").forEach(button => {
      button.classList.toggle("active", button.dataset.marketChannel === state.marketplaceSelected);
      button.setAttribute("aria-pressed", String(button.dataset.marketChannel === state.marketplaceSelected));
    });
  }
  $$(".market-select").forEach(button => {
    button.onclick = () => {
      state.marketplaceSelected = button.dataset.marketChannel;
      showSelected();
    };
  });
  showSelected();
}

async function inspectUncertainMarketplaceOperation(operationId, button, itemId = null) {
  if (button) button.disabled = true;
  try {
    const result = await api("/api/app/marketplace-operations/"
      + encodeURIComponent(operationId) + "/inspect-remote", {method:"POST"});
    const summary = result.resolved
      ? "The originally requested marketplace state is present now. No change was sent."
      : result.matched_now
        ? "The current state matches, but this historical operation cannot be confirmed. Review the recorded reason."
        : "The current marketplace state differs from the request. This does not prove the old write failed.";
    flash(summary);
    if (itemId) await openItemMarketplaces(itemId);
    else await refreshMarketplaceOperations();
    return result;
  } catch (error) {
    flash("Marketplace result was not verified: " + error.message, true);
    if (button) button.disabled = false;
    return null;
  }
}

async function openMarketplaceRecovery(kind, inventoryItemId = null, bookId = null) {
  if (kind === "biblio_photos" || kind === "biblio_compare") {
    if (currentConnectorPage() !== "biblio") await selectView("connector-biblio");
  }
  if (kind === "biblio_photos") {
    activateWorkspaceTab("connector", "photos");
    const panel = $(".biblio-photos-panel");
    if (!panel) return flash("BIBLIO photo repair is not available. Check connection settings.", true);
    panel.open = true;
    state.biblioPhotoExpanded = true;
    panel.scrollIntoView({behavior:"smooth",block:"center"});
    const select = $("#biblio-photo-book-select");
    if (bookId) {
      state.biblioPhotoTarget = bookId;
      await loadBiblioPhotoChoices();
      if (select) select.value = bookId;
      const field = $("#biblio-photo-book-id");
      if (field) field.value = bookId;
      await inspectBiblioPhotoTarget();
    } else if (select) select.focus();
    return;
  }
  if (kind === "biblio_compare") {
    activateWorkspaceTab("connector", "compare");
    const panel = $("#biblio-compare-panel");
    if (!panel || panel.classList.contains("hidden")) {
      return flash("Connect BIBLIO before comparing its inventory export.", true);
    }
    panel.open = true;
    panel.scrollIntoView({behavior:"smooth",block:"center"});
    $("#biblio-import-file")?.focus();
    return;
  }
  if (kind === "inspect_item" && inventoryItemId) {
    await selectView("inventory");
    activateWorkspaceTab("inventory", "items");
    await openItemMarketplaces(inventoryItemId);
  }
}

function renderMarketplaceOperations(data, rootSelector = "#marketplace-operations-list") {
  const root = $(rootSelector);
  if (!root) return;
  const scoped = rootSelector === "#connector-operations-list";
  const filterKey = scoped ? "connectorActivityFilter" : "marketplaceActivityFilter";
  const operations = (data?.operations || []).filter(op => op.channel !== "biblio");
  const needsReview = op => ["failed", "attention", "needs_verification"].includes(op.status);
  const openCount = operations.filter(needsReview).length;
  const workingCount = operations.filter(op => ["queued", "running"].includes(op.status)).length;
  const selectedFilter = state[filterKey] || (openCount ? "review" : "all");
  const statuses = {
    queued:"Waiting", running:"Sending", succeeded:"Finished",
    needs_verification:"Check needed", failed:"Failed",
    attention:"Check needed", cancelled:"Cancelled",
  };
  const priority = op => needsReview(op) ? 0 : ["queued", "running"].includes(op.status) ? 1 : 2;
  const visible = operations.slice().sort((a,b) => priority(a)-priority(b)
    || String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .filter(op => selectedFilter === "all" || needsReview(op));
  const actionLabel = op => op.type === "sync"
    ? op.channel === "biblio" ? "Listing update" : "Import"
    : ({publish:"Publish listing",update:"Update listing",photos:"Photos",
      close:"Close sold listing",verify:"Check listing"}[op.type] || op.type);
  const cards = visible.map(op => {
    const nextStep = op.next_step || null;
    const photoJob = op.channel === "biblio" && op.type === "photos";
    const failed = op.status === "failed";
    const attention = needsReview(op);
    const lastInspection = op.result?.inspection;
    const statusTone = failed ? "danger" : attention ? "warning"
      : ["queued","running"].includes(op.status) ? "info" : "neutral";
    const targetLabel = op.book_title || (op.target === "all" ? "All listings"
      : /^[0-9a-f-]{36}$/i.test(String(op.target || "")) ? "One listing"
      : op.target || "One listing");
    // Lead with a single explanation and an action, not several backend states.
    let explanation = "";
    if (photoJob && attention) {
      explanation = failed
        ? "The photo upload failed. Check the connection and which pictures are missing before sending anything again."
        : "Photos were sent, but we cannot tell whether BIBLIO displays them. Check the book before resending.";
    } else if (op.status === "needs_verification" || op.status === "attention") {
      explanation = op.can_inspect_remote
        ? "We could not confirm the change. Check the marketplace without sending it again."
        : (nextStep?.detail || "Check the result on the marketplace before trying again.");
    } else if (failed) {
      explanation = nextStep?.kind === "retry_import"
        ? "The import failed. You can try reading the marketplace again."
        : "This action did not finish. Check the details before trying again.";
    } else if (op.status === "succeeded") {
      explanation = op.verification === "no_remote_changes"
        ? "Nothing needed updating."
        : op.verification === "remote_verified" ? "Checked on the marketplace."
        : op.channel === "biblio"
          ? "Files sent. Check BIBLIO to confirm the changes appear."
          : "Finished.";
    } else {
      explanation = op.status === "queued" ? "Waiting to start." : "Working on it.";
    }
    const recoveryLabel = nextStep?.kind === "biblio_photos" ? "Check book photos"
      : nextStep?.kind === "biblio_compare" ? "Compare BIBLIO listings"
      : nextStep?.kind === "inspect_item" ? "Open listing"
      : nextStep?.label || "Review";
    const recovery = nextStep && ["biblio_photos","biblio_compare","inspect_item"].includes(nextStep.kind)
      ? '<button class="btn primary marketplace-operation-next" type="button" data-kind="'
        + esc(nextStep.kind) + '" data-item="' + esc(op.inventory_item_id || "")
        + '" data-book="' + esc(op.book_id || "") + '">'
        + esc(recoveryLabel) + '</button>' : "";
    const inspect = op.can_inspect_remote && nextStep?.kind === "inspect_remote"
      ? '<button class="btn primary marketplace-operation-inspect" type="button" data-id="'
        + esc(op.id) + '">Check marketplace</button>' : "";
    const retry = op.can_retry && nextStep?.kind === "retry_import"
      ? '<button class="btn primary marketplace-operation-retry" type="button" data-id="'
        + esc(op.id) + '">Try import again</button>' : "";
    const technicalFields = Object.entries(op.result || {}).filter(([key])=>key!=="inspection").slice(0,8)
      .map(([key,value])=>esc(key.replaceAll("_"," ") + ": " + String(value))).join(" · ");
    const details = [
      'Recorded ' + esc(when(op.created_at)),
      'Listing: ' + esc(targetLabel),
      'Status: ' + esc(op.status),
      'Verification: ' + esc(op.verification || "not checked"),
      op.error ? 'Error: ' + esc(op.error) : '',
      lastInspection?.checked_at ? 'Last check: ' + esc(when(lastInspection.checked_at)) : '',
      technicalFields,
    ].filter(Boolean).map(value=>'<p>' + value + '</p>').join("");
    return '<article class="marketplace-activity-row">'
      + '<div class="marketplace-activity-header"><strong>' + esc(op.channel.toUpperCase())
      + ' · ' + esc(actionLabel(op)) + '</strong>'
      + '<span class="operation-status operation-status-' + statusTone + '">'
      + esc(statuses[op.status] || "Needs review") + '</span></div>'
      + (op.book_title ? '<p class="marketplace-activity-book">' + esc(op.book_title) + '</p>' : "")
      + '<p class="marketplace-activity-description">' + esc(explanation) + '</p>'
      + (recovery || inspect || retry
          ? '<div class="marketplace-activity-actions">' + recovery + inspect + retry + '</div>' : '')
      + '<details class="operation-technical"><summary>Details</summary>'
      + '<div class="operation-technical-body">' + details + '</div></details>'
      + '</article>';
  }).join("");
  const headline = openCount ? openCount + ' ' + (openCount === 1 ? 'item' : 'items') + ' to check'
    : workingCount ? workingCount + ' in progress' : 'No items need checking';
  const reviewButton = '<button type="button" class="btn marketplace-activity-filter-button'
    + (selectedFilter === "review" ? ' active' : '') + '" data-filter="review" aria-pressed="'
    + (selectedFilter === "review") + '">Needs attention (' + openCount + ')</button>';
  const allButton = '<button type="button" class="btn marketplace-activity-filter-button'
    + (selectedFilter === "all" ? ' active' : '') + '" data-filter="all" aria-pressed="'
    + (selectedFilter === "all") + '">All activity (' + operations.length + ')</button>';
  root.innerHTML = '<div class="marketplace-activity-toolbar">'
    + '<strong class="marketplace-activity-count">' + headline + '</strong>'
    + '<div class="marketplace-activity-filter" role="group" aria-label="Activity filter">'
    + reviewButton + allButton + '</div></div>'
    + '<div class="marketplace-activity-list">'
    + (cards || '<p class="marketplace-activity-empty">'
      + (selectedFilter === "review" ? "Nothing needs your attention." : "No activity recorded.")
      + '</p>') + '</div>';
  $$(".marketplace-activity-filter-button").forEach(button => {
    button.onclick = () => {
      state[filterKey] = button.dataset.filter;
      renderMarketplaceOperations(data, rootSelector);
    };
  });
  $$(".marketplace-operation-inspect").forEach(button => {
    button.onclick = () => inspectUncertainMarketplaceOperation(button.dataset.id, button);
  });
  $$(".marketplace-operation-next").forEach(button => {
    button.onclick = () => openMarketplaceRecovery(
      button.dataset.kind, button.dataset.item || null, button.dataset.book || null);
  });
  $$(".marketplace-operation-retry").forEach(button => {
    button.onclick = async () => {
      if (!window.confirm("Try importing this marketplace's data again? This only reads listings and orders; it will not change stock or publish anything.")) return;
      button.disabled = true;
      try {
        await api("/api/app/marketplace-operations/" + encodeURIComponent(button.dataset.id)
          + "/retry", {method:"POST"});
        flash("Import scheduled. Check Activity for the result.");
        await refreshMarketplaceOperations();
      } catch (error) {
        flash("Couldn't start the import: " + error.message, true);
        button.disabled = false;
      }
    };
  });
}
async function refreshMarketplaceOperations() {
  const requestedView = state.view;
  const channel = currentConnectorPage();
  const [data, scoped] = await Promise.all([
    api("/api/app/marketplace-operations?limit=60"),
    channel ? api("/api/app/marketplace-operations?channel="
      + encodeURIComponent(channel) + "&limit=60") : Promise.resolve(null),
  ]);
  if (state.view !== requestedView) return;
  renderMarketplaceOperations(data);
  if (scoped) renderMarketplaceOperations(scoped, "#connector-operations-list");
}

const developerPanel = $("#marketplace-development-panel");
if (developerPanel) developerPanel.addEventListener("toggle", async () => {
  if (!developerPanel.open) return;
  const root = $("#marketplace-development");
  root.textContent = "Loading technical diagnostics…";
  try {
    const development = await api("/api/app/connectors/development");
    if (developerPanel.open) {
      state.marketplaceDevelopment = development;
      renderMarketplaceDevelopment(development);
    }
  } catch (error) {
    if (developerPanel.open) root.textContent = "Could not load diagnostics: " + error.message;
  }
});
["#marketplace-operations-panel", "#connector-page-activity"].forEach(selector => {
  const panel = $(selector);
  if (panel) panel.addEventListener("toggle", () => {
    if (panel.open) refreshMarketplaceOperations().catch(error =>
      flash("Could not load marketplace activity: " + error.message, true));
  });
});

$("#marketplace-operations-refresh").onclick = async () => {
  const button = $("#marketplace-operations-refresh");
  button.disabled = true;
  try { await refreshMarketplaceOperations(); }
  catch (error) { flash(error.message, true); }
  finally { button.disabled = false; }
};

// Connection health deliberately separates saved credentials, successful
// remote read access, imported data and a failed latest attempt.
function connectorHealth(connector) {
  if (connector?.channel === "vestiaire") return {state:"ready",label:"Manual workflow",message:"No remote connection. Listing changes are confirmed by you.",next:"Prepare a listing from Inventory."};
  const last = connector?.last_run || {};
  const check = connector?.connection_check || {};
  const failedImport = ["failed", "error"].includes(String(last.status || "").toLowerCase());
  if (connector?.authorization_required) return {
    state:"attention", label:"Authorize account",
    message:"App settings are saved, but account authorization is incomplete.",
    next:"Open settings and authorize the marketplace.",
  };
  if (!connector?.configured) return {
    state:"setup",label:"Not set up",
    message:"Add your marketplace credentials before importing.",
    next:"Set up connection.",
  };
  if (check.status === "failed") return {
    state:"attention",label:"Read access failed",
    message:"The last connection check could not read the marketplace.",
    next:"Review credentials or permissions, then run the test again.",
  };
  if (failedImport) return {
    state:"attention",label:"Import failed",
    message:"The latest import did not complete. An earlier import may still be available.",
    next:"Check recent marketplace activity and test access before importing again.",
  };
  if (["queued", "running"].includes(String(last.status || "").toLowerCase())) return {
    state:"busy",label:"Import in progress",
    message:"The dashboard has started an import; it is not confirmed complete yet.",
    next:"Refresh activity to see whether it finished.",
  };
  if (check.status === "passed" && check.checked_at) {
    const age = Date.now() - Date.parse(check.checked_at);
    if (Number.isFinite(age) && age > 30 * 86400000) return {
      state:"unverified",label:"Check is outdated",
      message:"Read access was checked more than 30 days ago; permissions may have changed.",
      next:"Test the connection again before relying on a new import.",
    };
    return {
      state:"verified",label:connector.channel === "biblio" ? "FTP login checked" : "Read access checked",
      message:connector.channel === "biblio"
        ? "FTP login and directory access were checked. Book and photo publication were not verified."
        : connector.channel === "ebay"
          ? "Active-listing read access passed. Order imports and listing writes were not tested."
          : "Catalog/order read access passed. Publishing and stock writes were not tested.",
      next:connector.channel === "biblio"
        ? "Send changed listings, then compare with a BIBLIO export to verify processing."
        : connector.last_synced_at
          ? "Review imported listings in Inventory."
          : "Import marketplace data to populate the dashboard.",
    };
  }
  return {
    state:"unverified",label:"Credentials saved",
    message:connector.last_synced_at
      ? "An earlier import exists, but current credentials have not been tested."
      : "Marketplace credentials are stored; remote access has not been checked.",
    next:connectorSchemas[connector.channel]?.test
      ? "Test read access, then import the listings."
      : "Import to check whether the integration can read your account.",
  };
}

async function testMarketplaceConnection(channel, button) {
  if (channel !== "biblio" && !connectorSchemas[channel]?.test) return;
  const title = connectorSchemas[channel].title;
  if (button) button.disabled = true;
  try {
    const result = await api("/api/app/connectors/" + encodeURIComponent(channel)
      + "/test-connection", {method:"POST"});
    const message = channel === "biblio"
      ? "BIBLIO: FTP login checked. Book and photo publication were not checked."
      : channel === "ebay"
        ? "eBay: seller listing access confirmed. Order import and listing edits were not tested."
        : title + ": read access confirmed. Publishing and stock edits were not tested.";
    if (state.connectorChannel === channel) $("#connector-config-status").textContent = message;
    flash(message);
    await connections();
    return result;
  } catch (error) {
    const message = title + ": connection check failed. " + error.message;
    if (state.connectorChannel === channel) $("#connector-config-status").textContent = message;
    flash(message, true);
    await connections().catch(() => {});
    return null;
  } finally {
    if (button) button.disabled = false;
  }
}

function renderBiblioDashboardPostings(rows) {
  const root = $("#biblio-postings-content");
  if (!root) return;
  const query = ($("#biblio-postings-search")?.value || "").trim().toLowerCase();
  const items = (rows || []).filter(item =>
    [item.title, item.book_id].some(value => String(value || "").toLowerCase().includes(query)));
  const limit = Math.max(12, Number(state.biblioBookVisibleLimit || 12));
  const shown = items.slice(0, limit);
  const selected = items.find(item =>
    String(item.book_id || "") === String(state.biblioSelectedBookId || ""));
  const status = item => item.dashboard_removed ? "Removed here"
    : item.remote_missing ? "Missing on BIBLIO" : "Prepared";
  const bookRows = shown.map(item => {
    const chosen = selected && String(selected.book_id) === String(item.book_id);
    return '<button class="biblio-book-pick' + (chosen ? ' selected' : '')
      + '" type="button" data-book="' + esc(item.book_id)
      + '" aria-pressed="' + Boolean(chosen) + '">'
      + '<span class="biblio-book-name">' + esc(item.title || "Untitled") + '</span>'
      + (item.dashboard_removed || item.remote_missing
        ? '<span class="biblio-book-status' + (item.remote_missing ? ' needs-check' : '')
          + '">' + esc(status(item)) + '</span>' : '')
      + '</button>';
  }).join("");
  let selectedHtml = "";
  if (selected) {
    const removed = Boolean(selected.dashboard_removed);
    const photoIssue = /error|fail|uncertain/i.test(String(selected.photo_state || ""));
    const explanation = removed
      ? "This record was removed from the dashboard. The BIBLIO listing was not deleted."
      : selected.remote_missing
        ? "This book was missing from the last complete BIBLIO export. Check the seller account before resending."
        : "Prepared in your dashboard. Check BIBLIO to confirm whether it is published.";
    selectedHtml = '<section class="biblio-book-detail" aria-label="Selected book">'
      + '<div class="biblio-book-detail-top"><div>'
      + '<h3>' + esc(selected.title || "Untitled") + '</h3>'
      + '<p>Book ID ' + esc(selected.book_id) + '</p></div>'
      + '<button class="btn biblio-close-book" type="button" aria-label="Close book details">Close</button>'
      + '</div>'
      + '<p class="biblio-book-guidance">' + esc(explanation) + '</p>'
      + (!removed ? '<p class="biblio-book-photo-status">'
        + Number(selected.photo_count || 0) + ' source photos'
        + (photoIssue ? ' · Photo upload needs checking' : '')
        + '</p>' : '')
      + '<div class="biblio-book-actions">'
      + (!removed ? '<button class="btn primary biblio-check-book-photos" type="button" data-book="'
        + esc(selected.book_id) + '" data-item="' + esc(selected.inventory_item_id || "")
        + '">Check photos</button>' : '')
      + (!removed && selected.remote_missing
        ? '<button class="btn biblio-resend-book" type="button" data-book="'
          + esc(selected.book_id) + '">Resend book details…</button>' : '')
      + '<button class="btn biblio-posting-action" type="button" data-item="'
      + esc(selected.inventory_item_id || "") + '" data-book="' + esc(selected.book_id)
      + '" data-action="' + (removed ? 'readd' : 'remove') + '">'
      + (removed ? 'Review and re-add…' : 'Remove from dashboard…') + '</button>'
      + '</div></section>';
  }
  root.innerHTML =
    '<div class="biblio-book-results-head"><span>' + items.length
    + (items.length === 1 ? ' book' : ' books')
    + (query ? ' found' : ' prepared in dashboard') + '</span>'
    + (items.length > shown.length ? '<span>Showing ' + shown.length + '</span>' : '')
    + '</div>'
    + selectedHtml
    + '<div class="biblio-book-list" aria-label="Books">'
    + (bookRows || '<p class="biblio-book-empty">'
      + (query ? 'No matching books. Try another title or Book ID.'
        : 'No BIBLIO books in the dashboard yet.') + '</p>')
    + '</div>'
    + (items.length > shown.length
      ? '<button class="btn biblio-show-more-books" type="button">Show more books</button>' : '')
    + '<p class="biblio-book-footnote">Prepared books are not necessarily published on BIBLIO.</p>';
  $$(".biblio-book-pick").forEach(button => {
    button.onclick = () => {
      state.biblioSelectedBookId = button.dataset.book;
      renderBiblioDashboardPostings(rows);
      root.querySelector(".biblio-book-detail h3")?.scrollIntoView({
        behavior:"smooth", block:"nearest"
      });
    };
  });
  $(".biblio-close-book")?.addEventListener("click", () => {
    const bookId = state.biblioSelectedBookId;
    state.biblioSelectedBookId = null;
    renderBiblioDashboardPostings(rows);
    const pick = Array.from(root.querySelectorAll(".biblio-book-pick"))
      .find(button => button.dataset.book === bookId);
    pick?.focus();
  });
  $(".biblio-show-more-books")?.addEventListener("click", () => {
    state.biblioBookVisibleLimit = limit + 12;
    renderBiblioDashboardPostings(rows);
    $(".biblio-show-more-books")?.focus();
  });
  $$(".biblio-check-book-photos").forEach(button => {
    button.onclick = () => openMarketplaceRecovery(
      "biblio_photos", button.dataset.item || null, button.dataset.book || null);
  });
  $$(".biblio-resend-book").forEach(button => {
    button.onclick = async () => {
      const bookId = button.dataset.book;
      if (!window.confirm("Resend this book's inventory details to BIBLIO? "
        + "Photos and other books will not be resent. Check BIBLIO Upload History first.")) return;
      button.disabled = true;
      try {
        const result = await api("/api/app/connectors/biblio/retry-listing-inventory", {
          method:"POST", body:JSON.stringify({book_id:bookId}),
        });
        flash(result.already_queued ? "This book is already queued." :
          "Book details queued. Check BIBLIO Upload History to confirm processing.");
        await connections();
      } catch (error) {
        flash("Could not resend book details: " + error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".biblio-posting-action").forEach(button => {
    button.onclick = async () => {
      if (button.dataset.action === "readd") {
        await selectView("inventory");
        await openBiblioPublish(button.dataset.item);
        return;
      }
      const bookId = button.dataset.book;
      if (!window.confirm("Remove " + bookId + " only from this dashboard? "
        + "It will remain on BIBLIO. No deletion will be sent.")) return;
      button.disabled = true;
      try {
        await api("/api/app/inventory/" + encodeURIComponent(button.dataset.item)
          + "/marketplaces/biblio/remove-local", {
            method:"POST", body:JSON.stringify({book_id:bookId}),
          });
        state.biblioBookChoices = null;
        state.biblioSelectedBookId = null;
        flash("Removed from dashboard. The BIBLIO listing has not been deleted.");
        await loadBiblioDashboardPostings();
      } catch (error) {
        button.disabled = false;
        flash("Could not remove dashboard record: " + error.message,true);
      }
    };
  });
}
async function loadBiblioDashboardPostings() {
  if (currentConnectorPage() !== "biblio") return;
  const data = await api("/api/app/connectors/biblio/dashboard-postings");
  if (currentConnectorPage() !== "biblio") return;
  state.biblioDashboardPostings = data.postings || [];
  renderBiblioDashboardPostings(state.biblioDashboardPostings);
}
const biblioPostingsPanel = $("#biblio-dashboard-postings-panel");
if (biblioPostingsPanel) biblioPostingsPanel.addEventListener("toggle", () => {
  if (biblioPostingsPanel.open && currentConnectorPage() === "biblio")
    loadBiblioDashboardPostings().catch(error =>
      $("#biblio-postings-content").textContent = "Could not load postings: " + error.message);
});
const biblioPostingsSearch = $("#biblio-postings-search");
if (biblioPostingsSearch) biblioPostingsSearch.oninput =
  () => renderBiblioDashboardPostings(state.biblioDashboardPostings || []);
const biblioPostingsRefresh = $("#biblio-postings-refresh");
if (biblioPostingsRefresh) biblioPostingsRefresh.onclick = async () => {
  biblioPostingsRefresh.disabled = true;
  try { await loadBiblioDashboardPostings(); }
  catch (error) { flash("Could not refresh postings: " + error.message,true); }
  finally { biblioPostingsRefresh.disabled = false; }
};


function bridgeUpdaterRequest(mode, enabled) {
  const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Date.now() + "-" + Math.random();
  return new Promise(resolve => {
    const listener = event => {
      if (event.source !== window || event.origin !== location.origin ||
          event.data?.type !== "reseller-bridge-update-response" || event.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", listener);
      resolve(event.data.result || null);
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", listener);
      resolve(null);
    }, mode === "status" ? 8000 : 100000);
    window.addEventListener("message", listener);
    window.postMessage({type:"reseller-bridge-update-request", id, mode, enabled}, location.origin);
  });
}
function mountBridgeUpdater() {
  const panel = $(".bridge-updater");
  if (!panel) return;
  const text = panel.querySelector(".bridge-update-status");
  const versions = panel.querySelector(".bridge-update-versions");
  const check = panel.querySelector(".bridge-update-check");
  const update = panel.querySelector(".bridge-update-now");
  const auto = panel.querySelector(".bridge-update-auto");
  const checkbox = auto.querySelector("input");
  const setup = panel.querySelector(".bridge-update-setup");
  const octets = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(location.hostname)
    ? location.hostname.split(".").map(Number) : [];
  const privateLan = location.protocol === "http:" && octets.length === 4 &&
    octets.every(n => n >= 0 && n <= 255) &&
    (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168));
  const supportedOrigin = location.protocol === "https:" ||
    ["localhost","127.0.0.1","[::1]"].includes(location.hostname) || privateLan;
  if (privateLan) {
    const warning = document.createElement("p");
    warning.className = "muted";
    warning.textContent = "Private-network HTTP: the installer asks you to trust " + location.origin +
      " once. Updates are not authenticated against network tampering.";
    setup.appendChild(warning);
  }
  let generation = 0, poll;
  const refresh = async (mode = "status", enabled) => {
    const request = ++generation;
    clearTimeout(poll);
    check.disabled = true;
    update.disabled = true;
    checkbox.disabled = true;
    if (mode === "manual") text.textContent = "Preparing extension update…";
    if (!supportedOrigin) {
      text.textContent = "Automatic updates require HTTPS, loopback HTTP or a trusted private IPv4 dashboard. Use the manual extension download above.";
      versions.textContent = "Available: v" + (panel.dataset.latest || "unknown");
      check.disabled = false;
      return;
    }
    const result = await bridgeUpdaterRequest(mode, enabled);
    if (!panel.isConnected || request !== generation) return;
    check.disabled = false;
    const latest = result?.latest || panel.dataset.latest || "unknown";
    versions.textContent = (result?.installed ? "Installed: v" + result.installed + " · " : "") + "Available: v" + latest;
    if (!result) {
      text.textContent = mode === "status"
        ? "Automatic updater not detected in this browser. Install it once, or reload the dashboard after an extension update."
        : "The extension may be reloading. Checking its new version…";
      setup.classList.toggle("hidden", mode !== "status");
      update.classList.add("hidden");
      auto.classList.add("hidden");
      if (mode !== "status") poll = setTimeout(() => { if(panel.isConnected) refresh(); }, 2500);
      return;
    }
    const status = result.state || "error";
    const pending = ["waiting","reloading","verifying"].includes(status);
    setup.classList.toggle("hidden", status !== "setup-required");
    auto.classList.toggle("hidden", result.supported !== true && status !== "waiting");
    if (typeof result.auto === "boolean") checkbox.checked = result.auto;
    checkbox.disabled = pending || result.supported !== true;
    update.classList.toggle("hidden", !result.available || pending);
    update.disabled = pending || !result.available;
    const descriptions = {
      "setup-required": "Install the local updater once. Your existing Chrome pairing will be retained.",
      "current": "This browser is up to date.",
      "available": "An extension update is available.",
      "waiting": "Waiting for the current Vinted sync to finish.",
      "reloading": "Extension files updated. Reloading Chrome Bridge…",
      "verifying": "Verifying the new bridge and dashboard connection…",
      "rolled-back": "The last release was rolled back. Automatic retry is disabled for that release.",
      "not-paired": "Updater installed. Pair the extension to enable update detection.",
      "error": "The extension updater could not complete its check."
    };
    text.textContent = (descriptions[status] || descriptions.error) +
      (result.error ? " " + result.error : "");
    if (pending) poll = setTimeout(() => { if(panel.isConnected) refresh(); }, 5000);
  };
  check.onclick = () => refresh();
  update.onclick = () => refresh("manual");
  checkbox.onchange = () => refresh("set-auto", checkbox.checked);
  panel.bridgeUpdateRefresh = refresh;
  void refresh();
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("message", event => {
  if (event.source === window && event.origin === location.origin && event.data?.type === "reseller-bridge-update-ready")
    $(".bridge-updater")?.bridgeUpdateRefresh?.();
});

function marketplaceLogo(channel) {
  const available = ["vinted","vestiaire","ebay","etsy","woocommerce","shopify",
    "bigcommerce","squarespace","wix","depop"];
  if (!available.includes(channel)) return "";
  return '<svg class="marketplace-logo" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + '<use href="/app-static/marketplace-logos.svg#' + channel + '"></use></svg>';
}

function marketplaceCard(connector) {
  const channel = connector.channel;
  const label = connector.display_name || connectorSchemas[channel]?.title || channel;
  const health = channel === "vinted"
    ? {state:connector.last_synced_at ? "verified" : "setup",
       label:connector.last_synced_at ? "Browser data received" : "Pair a Chrome browser"}
    : connectorHealth(connector);
  const detail = channel === "vinted" ? "Browser pairing and sync"
    : channel === "vestiaire" ? "Prepare and track manual listings"
    : connector.configured ? "Account, imports and activity" : "Set up an account";
  return '<button type="button" class="connector-overview-link marketplace-card" data-c="' + esc(channel)
    + '" data-connector-channel="' + esc(channel) + '"><span class="marketplace-card-brand">'
    + marketplaceLogo(channel) + '<strong>' + esc(label) + '</strong></span>'
    + '<span class="marketplace-card-status" data-state="' + esc(health.state) + '">' + esc(health.label) + '</span>'
    + '<span class="connector-overview-detail">' + esc(detail) + '</span>'
    + '<span class="marketplace-card-action" aria-hidden="true">Open <span>→</span></span></button>';
}

async function connections() {
  // A connector load may finish after the user has switched pages. Do not
  // render a stale account into the currently selected connector screen.
  const requestedView = state.view;
  if (state.biblioActivityTimer) {
    clearTimeout(state.biblioActivityTimer);
    state.biblioActivityTimer = null;
  }
  const [data, devices] = await Promise.all([
    api("/api/app/connectors"),
    api("/api/app/extension/devices"),
  ]);
  const biblioActivity = null;
  if (state.view !== requestedView) return data;
  state.connectors = (data.connectors || []).filter(row => row.channel !== "biblio");
  state.biblioActivity = biblioActivity;
  // Activity is requested only when the user opens it, not on every
  // connection refresh. This keeps ordinary pages fast and quiet.
  if ($("#marketplace-operations-panel")?.open || $("#connector-page-activity")?.open) {
    try { await refreshMarketplaceOperations(); }
    catch {
      const message = "Activity is unavailable. Refresh to try again.";
      if ($("#marketplace-operations-panel")?.open) $("#marketplace-operations-list").textContent = message;
      if ($("#connector-page-activity")?.open) $("#connector-operations-list").textContent = message;
    }
  }
  if (state.view !== requestedView) return data;
  if (requestedView === "connector-biblio" && $("#biblio-dashboard-postings-panel")?.open) {
    loadBiblioDashboardPostings().catch(error =>
      flash("Could not load BIBLIO dashboard postings: " + error.message, true));
  }
  const featured = state.connectors.filter(connector =>
    connectorPageChannels.includes(connector.channel)
    && (connector.configured || ["vinted","vestiaire"].includes(connector.channel))
  ).sort((a, b) => {
    const priority = {vinted: 0, vestiaire: 1};
    return (priority[a.channel] ?? 5) - (priority[b.channel] ?? 5);
  });
  const other = state.connectors.filter(connector =>
    connectorPageChannels.includes(connector.channel) && !featured.includes(connector));
  const connected = featured.filter(connector => connector.channel !== "vestiaire" &&
    (connector.channel === "vinted" ? Boolean(connector.last_synced_at) : connector.configured));
  const manual = featured.filter(connector => connector.channel === "vestiaire");
  const attention = connected.filter(connector => connector.channel !== "vinted" &&
    connectorHealth(connector).state === "attention");
  $("#connection-health-summary").textContent =
    connected.length + " connected" + (manual.length ? " · " + manual.length + " manual" : "")
    + (attention.length ? " · " + attention.length + " need attention" : "");
  const connectorHtml = (connector) => {
    const channel = connector.channel;
    const ready = Boolean(connector.operational);
    const display = esc(connector.display_name);
    const name = esc(channel);
    const health = connectorHealth(connector);
    const lastSeen = connector.last_synced_at ? "Last successful import: " + esc(when(connector.last_synced_at))
      : "No successful import recorded";
    const latestAttempt = connector.last_run?.started_at
      ? '<p class="connector-last-attempt">Last import attempt: '
        + esc(when(connector.last_run.started_at)) + ' · '
        + esc(connector.last_run.status || "unknown") + '</p>' : "";
    const configure = connectorSchemas[channel]
      ? '<button class="btn configure" data-c="' + name + '" type="button">'
        + (connector.configured ? 'Connection settings' : 'Set up connection') + '</button>' : '';
    if (channel === "biblio") {
      const biblioStats = biblioActivity?.health || {};
      const pending = Number(biblioStats.inventory_changes_pending || 0)
        + Number(biblioStats.deletes_pending || 0);
      const photoAttention = Number(biblioStats.photo_attention || 0);
      return '<section class="connector connector--biblio" data-connector-channel="biblio" aria-label="BIBLIO">'
        + '<div class="connector-header connector-status-only">'
        + '<span class="connection-state ' + esc(health.state) + '">'
        + esc(ready ? health.label : "Connect your account") + '</span></div>'
        + '<div class="connector-task-grid" aria-label="BIBLIO tasks">'
        + '<button class="connector-task-card biblio-go-inventory" type="button">'
        + '<strong>Publish a book <span aria-hidden="true">→</span></strong>'
        + '<span>Choose a book in Inventory and review its details.</span></button>'
        + '<button class="connector-task-card biblio-fix-photos" type="button"' + (ready ? '' : ' disabled') + '>'
        + '<strong>Check book photos <span aria-hidden="true">→</span></strong>'
        + '<span>' + (photoAttention ? photoAttention + ' books to review.' : 'Choose a book and check the photos shown on BIBLIO.') + '</span></button>'
        + '<button class="connector-task-card biblio-verify" type="button"' + (ready ? '' : ' disabled') + '>'
        + '<strong>Check my BIBLIO listings <span aria-hidden="true">→</span></strong>'
        + '<span>Compare with a file exported from your seller account.</span></button>'
        + '</div>'
        + (ready
          ? '<div class="connector-action-strip"><div><strong>'
            + (pending ? pending + ' change' + (pending === 1 ? '' : 's') + ' ready to send'
              : 'No pending changes') + '</strong>'
            + '<p>' + (pending ? 'Check BIBLIO after sending to confirm the books appear.'
              : 'Use Publish a book to prepare another listing.') + '</p></div>'
            + '<button class="btn primary sync" data-c="biblio" type="button"'
            + (pending ? '' : ' disabled title="No changes waiting to be sent"')
            + '>Send ' + (pending ? pending + ' pending change' + (pending === 1 ? '' : 's') : 'changes') + '</button></div>'
          : '<div class="connector-action-strip"><div><strong>Account setup needed</strong>'
            + '<p>Connect your BIBLIO seller account before sending books or photos.</p></div>'
            + '<button class="btn primary configure" data-c="biblio" type="button">Connect BIBLIO</button></div>')
        + renderBiblioActivity(biblioActivity, ready)
        + '<details class="connection-technical-help connector-account-help"><summary>Account and photo setup</summary>'
        + '<p>Before the first upload, check BIBLIOdirect → Inventory → Upload Settings: '
        + 'the seller-side import filter must match the selected file format. '
        + 'Successful FTP transfer does not prove the book is live.</p>'
        + '<p>Photos use the BIBLIO filename pattern BookID.jpg, BookID_1.jpg, BookID_2.jpg. '
        + 'Your seller account must support this pattern for multiple photos to appear. '
        + '<a href="https://help.biblio.com/en/support/solutions/articles/70000339419" target="_blank" rel="noopener noreferrer">BIBLIO photo setup guide</a>.</p>'
        + '<p>' + esc(health.message) + ' ' + esc(health.next) + '</p></details>'
        + '<div class="connector-settings-row">'
        + (ready ? '<button class="btn test-marketplace" data-c="biblio" type="button">Check account access</button>' : '')
        + '</div>'
        + '</section>';
    }
    if (channel === "vestiaire") {
      return '<section class="connector"><div class="connector-header"><div><h2>Vestiaire Collective</h2><p>Manual cross-listing; no account credentials or website automation.</p></div><span class="connection-state ready">Manual</span></div>'
        + '<p>Choose an inventory item and use Cross-list to prepare a draft, export photos and confirm its publication or sale.</p>'
        + '<div class="actions"><button class="btn primary" type="button" id="vestiaire-go-inventory">Open inventory</button><a class="btn" href="https://www.vestiairecollective.com/" target="_blank" rel="noopener noreferrer">Open Vestiaire</a><a class="btn" href="https://seller-api-docs.vestiairecollective.com/" target="_blank" rel="noopener noreferrer">Seller API access</a></div></section>';
    }
    if (channel === "vinted") {
      const paired = (devices.devices || []).filter(device => !device.revoked).length;
      return '<section class="connector connector--vinted" data-connector-channel="vinted" aria-label="Vinted">'
        + '<div class="connector-header"><div><h2>Vinted</h2><p>Your Vinted data comes from the Chrome browser extension while you are signed in to Vinted.</p></div>'
        + '<span class="connection-state ' + (paired ? 'ready' : 'not-ready') + '">'
        + (paired ? paired + ' browser' + (paired === 1 ? '' : 's') + ' paired' : 'Browser not paired') + '</span></div>'
        + '<div class="connector-action-strip"><div><strong>' + (paired ? 'Your browser is connected' : 'Connect your browser')
        + '</strong><p>' + (paired ? 'Vinted sends saved listing data from your browser; no aggressive background scans.'
          : 'Install the extension and pair it to receive listing updates.') + '</p></div>'
        + '<button class="btn primary pair" type="button">' + (paired ? 'Connect another browser' : 'Connect Chrome') + '</button></div>'
        + '<div class="connector-utility-actions"><a class="btn" href="'
        + esc(devices.download_url || "/downloads/reseller-chrome-bridge.zip")
        + '">Download Chrome extension v' + esc(devices.latest_version || state.me?.bridge_version || "unknown") + '</a>'
        + '<button class="btn vinted-open-browsers" type="button">Manage browsers</button></div>'
        + '<section class="connector-action-strip bridge-updater" data-latest="' + esc(devices.latest_version || state.me?.bridge_version || "") + '">'
        + '<div><strong>Chrome extension updates</strong>'
        + '<p class="bridge-update-status" role="status">Checking this browser…</p>'
        + '<p class="bridge-update-versions muted"></p></div>'
        + '<div class="connector-utility-actions">'
        + '<button class="btn bridge-update-check" type="button">Check version</button>'
        + '<button class="btn primary bridge-update-now hidden" type="button">Update extension</button>'
        + '<label class="bridge-update-auto hidden"><input type="checkbox" checked> Install updates automatically</label></div>'
        + '<div class="bridge-update-setup hidden"><a class="btn" href="/downloads/reseller-bridge-updater.py">Download one-time updater (macOS / Linux)</a>'
        + '<p>Finish any Vinted sync, then run <code>python3 ~/Downloads/reseller-bridge-updater.py</code> in Terminal. '
        + 'Choose the existing unpacked extension folder and enter its ID from chrome://extensions. '
        + 'Reload the existing extension once. Do not remove it or pair again. Python 3.9 or newer is required.</p></div></section>'
        + '<details class="connection-technical-help connector-account-help">'
        + '<summary>Update the Chrome extension without reconnecting</summary>'
        + '<p>Keep the existing extension installed. Extract the new ZIP over the files in the '
        + '<strong>same folder</strong> that is already loaded in Chrome, then click <strong>Reload</strong> '
        + 'in chrome://extensions. Your saved browser connection is preserved.</p>'
        + '<p>Do not remove the extension, choose Load unpacked again, or move it to a new versioned folder. '
        + 'Those actions can create a different extension ID and require a new pairing.</p></details>'
        + '<div class="pairing-inline hidden"><p>Enter this code in the Chrome extension within 10 minutes:</p>'
        + '<strong class="pair-code pair-code-inline"></strong></div>'
        + '<p class="connector-workflow-hint">Updates are deliberately limited to at most once every two hours. '
        + 'The extension does not open or refresh Vinted tabs in the background. '
        + 'If Vinted restricts access, syncing pauses for 24 hours.</p>'
        + '<p class="connector-last-sync">Latest Vinted data received: <strong>'
        + (connector.last_synced_at ? esc(when(connector.last_synced_at)) : 'not recorded yet')
        + '</strong></p>'
        + '</section>';
    }
    const statusText = health.label;
    return '<section class="connector connector--other" data-connector-channel="' + name + '">'
      + '<div class="connector-header"><div><h2>' + display + '</h2>'
      + '<p>Bring marketplace listings and sales into your dashboard.</p></div>'
      + '<span class="connection-state ' + esc(health.state) + '">' + esc(statusText) + '</span></div>'
      + '<p class="connector-health-copy">' + esc(health.message) + '</p>'
      + '<div class="connector-action-strip"><div><strong>'
      + (connector.sync_available ? 'Bring in your latest listings' : 'Set up your account') + '</strong>'
      + '<p>' + esc(health.next) + '</p></div><div class="connector-utility-actions">'
      + (connector.sync_available
        ? '<button class="btn primary sync" data-c="' + name + '" type="button">'
          + (health.state === "attention" ? "Retry import…" : "Import listings") + '</button>'
        : '')
      + configure + '</div></div>'
      + (connector.operational && connectorSchemas[channel]?.test
        ? '<button class="btn test-marketplace" data-c="' + name
          + '" type="button">Check account access</button>' : '')
      + '<p class="connector-last-sync">' + lastSeen + '</p>'
      + latestAttempt
      + '<details class="connection-technical-help"><summary>About this connection</summary>'
      + '<p class="connector-workflow-hint">' + esc(connector.description) + '</p>'
      + (connector.note ? '<p class="connector-workflow-hint">' + esc(connector.note) + '</p>' : "")
      + '<p class="muted">Import reads marketplace data; it does not edit remote listings.</p></details>'
      + '</section>';
  };
  $("#connector-grid").innerHTML = featured.map(marketplaceCard).join("");
  $("#connector-other-grid").innerHTML = other.map(marketplaceCard).join("");
  $$(".connector-overview-link").forEach(button => {
    button.onclick = () => selectView("connector-" + button.dataset.c);
  });
  const selectedChannel = currentConnectorPage();
  $("#connector-page-biblio").classList.toggle("hidden", selectedChannel !== "biblio");
  $("#connector-page-vinted").classList.toggle("hidden", selectedChannel !== "vinted");
  const current = state.connectors.find(connector => connector.channel === selectedChannel);
  const pageLogo = $("#connector-page-logo");
  if (pageLogo) pageLogo.innerHTML = marketplaceLogo(selectedChannel);
  $("#connector-page-heading").textContent = current?.display_name
    || (selectedChannel === "vinted" ? "Vinted" : connectorSchemas[selectedChannel]?.title || "Marketplace");
  $("#connector-page-description").textContent = selectedChannel === "biblio"
    ? "Publish a book, correct photos or check what BIBLIO has listed."
    : selectedChannel === "vinted"
      ? "Connect your browser and review your latest Vinted updates."
      : "Import listings, manage your account or check an issue.";
  // Preserve panels the user has opened when refreshing, rather than making
  // expanded instructions unexpectedly disappear on every repaint.
  const openBiblioPanels = [".biblio-photos-panel", ".biblio-history-panel",
    ".biblio-recovery-panel", ".biblio-photo-manual-id", ".biblio-photo-advanced"]
    .filter(selector => $(selector)?.open);
  // Remove guidance carried over from a previously selected connector.
  $("#connector-page-settings .connector-account-help")?.remove();
  $("#connector-page-settings .connector-settings-row")?.remove();
  $("#connector-page-card").innerHTML = current ? connectorHtml(current)
    : '<p class="muted">This marketplace is not available in the current workspace.</p>';
  if (selectedChannel === "vinted") mountBridgeUpdater();
  if (selectedChannel === "vestiaire" && $("#vestiaire-go-inventory")) $("#vestiaire-go-inventory").onclick = () => selectView("inventory");

  // Keep technical recovery and the multi-step wizard out of the overview.
  // Moving actual DOM nodes (instead of duplicating them) preserves the same
  // IDs, inputs, event handlers and single source of truth.
  ["#connector-page-photos", "#connector-page-biblio-activity"].forEach(selector => {
    $(selector).replaceChildren();
  });
  if (selectedChannel === "biblio") {
    const photoWizard = $("#connector-page-card .biblio-photos-panel");
    if (photoWizard) $("#connector-page-photos").appendChild(photoWizard);
    for (const selector of [".biblio-history-panel", ".biblio-recovery-panel"]) {
      const panel = $("#connector-page-card " + selector);
      if (panel) $("#connector-page-biblio-activity").appendChild(panel);
    }
  }
  openBiblioPanels.forEach(selector => {
    const panel = $(selector);
    if (panel) panel.open = true;
  });
  if (selectedChannel === "biblio" && workspaceTabState.connector === "photos") {
    const wizard = $("#connector-page-photos .biblio-photos-panel");
    if (wizard) wizard.open = true;
  }
  // Technical FTP guidance belongs to Account, never between Overview tasks.
  const accountHelp = $("#connector-page-card .connector-account-help");
  if (accountHelp) $("#connector-page-settings").appendChild(accountHelp);
  const accountActions = $("#connector-page-card .connector-settings-row");
  if (accountActions) $("#connector-page-settings").appendChild(accountActions);

  // Hide irrelevant tabs; these are tasks, not arbitrary account internals.
  const isBiblio = selectedChannel === "biblio";
  const isVinted = selectedChannel === "vinted";
  const canRepairPhotos = isBiblio && Boolean($("#connector-page-photos .biblio-photos-panel"));
  $(".connector-photos-tab").classList.toggle("hidden", !canRepairPhotos);
  $(".connector-books-tab").classList.toggle("hidden", !isBiblio);
  $(".connector-compare-tab").classList.toggle("hidden", !isBiblio);
  const accountTab = $(".connector-account-tab");
  accountTab.textContent = isVinted ? "My browsers" : "Account";
  $("#connector-account-title").textContent = isVinted ? "Connected Chrome browsers" : "Account connection";
  $("#connector-account-help").textContent = isVinted
    ? "Manage devices that send Vinted updates to the dashboard."
    : "Review access and change how this marketplace is connected.";
  const accountHealth = current ? connectorHealth(current) : null;
  $("#connector-account-status").textContent = isVinted
    ? (devices.devices || []).filter(device => !device.revoked).length + " paired browser(s)"
    : accountHealth?.label || "Not connected";
  $("#connector-account-status-description").textContent = isVinted
    ? "The Chrome extension updates saved data without constant Vinted background scans."
    : accountHealth?.message || "Connect an account to get started.";
  $("#connector-account-configure").classList.toggle("hidden", isVinted || !connectorSchemas[selectedChannel]);
  if (selectedChannel !== "biblio" && ["photos","books","compare"].includes(workspaceTabState.connector)) {
    activateWorkspaceTab("connector", "overview");
  }
  $("#other-marketplaces-count").textContent = String(other.length);
  $("#other-marketplaces").classList.toggle("hidden", other.length === 0);
  const compareAvailable = state.connectors.some(connector =>
    connector.channel === "biblio" && connector.operational);
  $("#biblio-compare-panel").classList.toggle("hidden", !compareAvailable);
  const compareTab = $('[data-workspace-tabs="connector"] [data-workspace-tab="compare"]');
  if (compareTab) compareTab.classList.toggle("hidden", !isBiblio || !compareAvailable);
  if (!compareAvailable && workspaceTabState.connector === "compare") {
    activateWorkspaceTab("connector", "overview");
  }
  const openCompare = $(".biblio-open-compare");
  if (openCompare) openCompare.onclick = () => {
    activateWorkspaceTab("connector", "compare");
    const panel = $("#biblio-compare-panel");
    panel.open = true;
    panel.scrollIntoView({behavior:"smooth", block:"start"});
  };
  const trackedPanels = [
    [".biblio-photos-panel", "biblioPhotoExpanded"],
    [".biblio-history-panel", "biblioActivityExpanded"],
    [".biblio-recovery-panel", "biblioRecoveryExpanded"],
  ];
  trackedPanels.forEach(([selector, key]) => {
    const panel = $(selector);
    if (!panel) return;
    panel.addEventListener("toggle", () => {
      state[key] = panel.open;
      if (key === "biblioPhotoExpanded" && panel.open) loadBiblioPhotoChoices();
    });
  });
  if (state.biblioPhotoExpanded) loadBiblioPhotoChoices();

  document.querySelectorAll(".pair").forEach((button) => { button.onclick = () => pair(button); });
  $$(".configure").forEach((button) => {
    button.onclick = () => openConnectorConfig(button.dataset.c, data.connectors.find((row) => row.channel === button.dataset.c));
  });
  // The account shortcut keeps credentials separate from daily actions.
  $("#connector-account-configure").onclick = () => {
    if (!selectedChannel || !connectorSchemas[selectedChannel]) return;
    openConnectorConfig(selectedChannel, current);
  };
  // The actual connector controls exist on one dedicated page at a time.
  // Navigation cards on the overview never duplicate mutation buttons.

  $$(".test-marketplace").forEach(button => {
    button.onclick = () => testMarketplaceConnection(button.dataset.c, button);
  });
  $$(".biblio-go-inventory").forEach(button => {
    button.onclick = () => selectView("inventory");
  });
  $$(".biblio-fix-photos").forEach(button => {
    button.onclick = () => openMarketplaceRecovery("biblio_photos");
  });
  $$(".biblio-verify").forEach(button => {
    button.onclick = () => openMarketplaceRecovery("biblio_compare");
  });
  $$(".vinted-open-browsers").forEach(button => {
    button.onclick = () => {
      const panel = $("#paired-browsers-panel");
      activateWorkspaceTab("connector", "account");
      panel.open = true;
      panel.scrollIntoView({behavior:"smooth",block:"start"});
    };
  });
  $$(".sync").forEach((button) => {
    button.onclick = async () => {
      button.disabled = true;
      const channel = button.dataset.c;
      try {
        const result = await api("/api/app/connectors/" + channel + "/sync", { method: "POST" });
        flash(channel === "biblio"
          ? (result.already_queued
              ? "Your BIBLIO upload is already in the queue. No second upload was started."
              : "Changes queued for BIBLIO. You can follow the transfer below.")
          : (result.already_queued ? "This import is already queued." : "Import queued."));
        await connections();
      } catch (error) {
        flash("Could not start the " + (channel === "biblio" ? "BIBLIO upload" : "import")
          + ": " + error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  });
  $$(".biblio-retry-photos").forEach((button) => {
    button.onclick = async () => {
      if (!window.confirm("This resends the pictures for EVERY active BIBLIO listing. It is much larger than repairing one book and cannot confirm BIBLIO has displayed them. Do you want to resend all photos?")) return;
      button.disabled = true;
      try {
        await api("/api/app/connectors/biblio/retry-photos", { method: "POST" });
        flash("All BIBLIO photos queued for re-upload. Unchanged listing details will not be resent.");
        await connections();
      } catch (error) {
        flash(error.message, true);
        button.disabled = false;
      }
    };
  });
  $$(".biblio-full-sync").forEach((button) => {
    button.onclick = async () => {
      if (!window.confirm("This resends ALL active BIBLIO listings and photos, including unchanged ones. It may take longer and is usually unnecessary. Do you want to continue?")) return;
      button.disabled = true;
      try {
        await api("/api/app/connectors/biblio/full-sync", { method: "POST" });
        flash("Complete BIBLIO catalogue re-upload queued.");
        await connections();
      } catch (error) {
        flash(error.message, true);
        button.disabled = false;
      }
    };
  });

  const inspectPhotosButton = $("#biblio-inspect-photos");
  if (inspectPhotosButton) {
    inspectPhotosButton.onclick = () => inspectBiblioPhotoTarget();
    const field = $("#biblio-photo-book-id");
    field.oninput = () => resetBiblioPhotoInspection(field.value.trim());
    const chooser = $("#biblio-photo-book-select");
    if (chooser) chooser.onchange = () => {
      field.value = chooser.value;
      resetBiblioPhotoInspection(chooser.value);
    };
    field.onkeydown = event => {
      if (event.key === "Enter") {
        event.preventDefault();
        inspectBiblioPhotoTarget();
      }
    };
  }
  const backToBook = $("#biblio-photo-back-to-book");
  if (backToBook) backToBook.onclick = () => setBiblioPhotoStep("choose");
  const backToReview = $("#biblio-photo-back-to-review");
  if (backToReview) backToReview.onclick = () => setBiblioPhotoStep("review");

  const refreshPhotoSources = $("#biblio-refresh-photo-sources");
  if (refreshPhotoSources) {
    refreshPhotoSources.onclick = async () => {
      const bookId = state.biblioPhotoInspection?.book_id;
      if (!bookId) return flash("Choose a BIBLIO book first.", true);
      if (!window.confirm("Replace prepared photos for this book with its last saved Vinted photos? "
        + "This does not browse Vinted or send anything to BIBLIO.")) return;
      refreshPhotoSources.disabled = true;
      try {
        const result = await api("/api/app/connectors/biblio/refresh-photo-sources", {
          method: "POST", body: JSON.stringify({book_id:bookId}),
        });
        flash(result.changed
          ? "Updated " + result.staged_count + " prepared photos. Review them before sending."
          : "Prepared photos already match the saved Vinted listing.");
        // A source change invalidates all previously selected photo indices.
        state.biblioPhotoSelection = [];
        await inspectBiblioPhotoTarget();
      } catch (error) {
        flash("Could not update prepared photos: " + error.message, true);
      } finally {
        refreshPhotoSources.disabled = false;
      }
    };
  }

  const sendSelectedPhotos = $("#biblio-send-selected-photos");
  if (sendSelectedPhotos) {
    sendSelectedPhotos.onclick = () => {
      const info = state.biblioPhotoInspection;
      if (!info || state.biblioPhotoTarget !== info.book_id || !info.active) return;
      state.biblioPhotoSelection = biblioPhotoSelectedIndices();
      if (!state.biblioPhotoSelection.length) return flash("Choose at least one photo.", true);
      // This only opens the review stage. No upload occurs until the final button.
      setBiblioPhotoStep("confirm");
    };
  }

  const checkPhotoConnection = $("#biblio-photo-check-connection");
  if (checkPhotoConnection) checkPhotoConnection.onclick = async () => {
    checkPhotoConnection.disabled = true;
    const status = $("#biblio-photo-connection-result");
    if (status) status.textContent = "Checking BIBLIO access…";
    try {
      // Read-only login/directory check, never queues a photo or a Vinted request.
      await api("/api/app/connectors/biblio/test-connection", {method:"POST"});
      state.biblioPhotoConnectionChecked = true;
      if (status) status.textContent = "Connection check passed. Publication is not guaranteed.";
    } catch (error) {
      state.biblioPhotoConnectionChecked = false;
      if (status) status.textContent = "Connection still fails. No photos were sent. "
        + "Check account settings before retrying.";
      flash("BIBLIO connection check failed: " + error.message, true);
    } finally {
      checkPhotoConnection.disabled = false;
      setBiblioPhotoStep("confirm");
    }
  };

  const confirmSelectedPhotos = $("#biblio-confirm-selected-photos");
  if (confirmSelectedPhotos) {
    confirmSelectedPhotos.onclick = async () => {
      const info = state.biblioPhotoInspection;
      const indices = state.biblioPhotoSelection;
      if (!info?.active || info.book_id !== state.biblioPhotoTarget
          || !indices?.length) return;
      if (biblioPhotoAccessProblem(info) && !state.biblioPhotoConnectionChecked)
        return flash("Check your BIBLIO connection before resending photos.", true);
      confirmSelectedPhotos.disabled = true;
      try {
        await api("/api/app/connectors/biblio/retry-listing-photos", {
          method:"POST", body:JSON.stringify({book_id:info.book_id,photo_indices:indices}),
        });
        state.biblioPhotoSelection = [];
        setBiblioPhotoStep("done");
        // Avoid tearing down the wizard after queueing. A normal explicit
        // connection refresh remains available for checking later results.
      } catch (error) {
        flash("Could not queue the selected photos: " + error.message, true);
        setBiblioPhotoStep("confirm");
      } finally {
        confirmSelectedPhotos.disabled = false;
        setBiblioPhotoStep(state.biblioPhotoStep);
      }
    };
  }
  const checkAnotherBook = $("#biblio-photo-done-another");
  if (checkAnotherBook) checkAnotherBook.onclick = () => {
    state.biblioPhotoTarget = "";
    state.biblioPhotoInspection = null;
    state.biblioPhotoSelection = [];
    state.biblioPhotoError = "";
    const select = $("#biblio-photo-book-select");
    if (select) select.value = "";
    const field = $("#biblio-photo-book-id");
    if (field) field.value = "";
    setBiblioPhotoStep("choose");
  };
  const viewUploadStatus = $("#biblio-photo-done-activity");
  if (viewUploadStatus) viewUploadStatus.onclick = () => {
    activateWorkspaceTab("connector", "activity");
    refreshMarketplaceOperations().catch(error => flash(error.message, true));
  };
  // Restore the stage and selection on an ordinary status refresh.
  $$(".biblio-missing-photo-set input[type=checkbox]").forEach(input => {
    input.onchange = () => {
      state.biblioPhotoSelection = biblioPhotoSelectedIndices();
      setBiblioPhotoStep("review");
    };
  });
  setBiblioPhotoStep(state.biblioPhotoStep);

  const retryPhotosButton = $("#biblio-retry-listing-photos");
  if (retryPhotosButton) {
    retryPhotosButton.disabled = !state.biblioPhotoInspection?.active
      || !(state.biblioPhotoInspection.biblio_source_photos || state.biblioPhotoInspection.vinted_source_photos);
    retryPhotosButton.onclick = async () => {
      const info = state.biblioPhotoInspection;
      if (!info || $("#biblio-photo-book-id").value.trim() !== info.book_id) return;
      if (!window.confirm("Resend the photos for " + info.title
        + " (" + info.book_id + ")? The book details will not be reuploaded, and you will still need to check the photos on BIBLIO.")) return;
      retryPhotosButton.disabled = true;
      try {
        const result = await api("/api/app/connectors/biblio/retry-listing-photos", {
          method: "POST",
          body: JSON.stringify({ book_id: info.book_id }),
        });
        flash("Photos for " + result.book_id + " queued for re-upload. The book details will not be resent.");
        await inspectBiblioPhotoTarget();
        await connections();
      } catch (error) {
        state.biblioPhotoError = error.message;
        $("#biblio-photo-inspection").innerHTML = biblioPhotoInspectionHtml();
        flash(error.message, true);
      }
    };
  }

  const failedPhotosButton = $("#biblio-retry-failed-photos");
  if (failedPhotosButton) {
    const info = state.biblioPhotoInspection;
    failedPhotosButton.disabled = !info?.active || !info?.photo_error
      || !(info.successful_file_transfers > 0)
      || !(info.unconfirmed_file_transfers > 0);
    failedPhotosButton.onclick = async () => {
      const selected = state.biblioPhotoInspection;
      if (!selected || $("#biblio-photo-book-id").value.trim() !== selected.book_id) return;
      if (!window.confirm("Retry only the " + selected.unconfirmed_file_transfers
        + " photo file(s) without a matching successful FTP receipt? Previously accepted files will be skipped. This does not prove BIBLIO displays any photo.")) return;
      failedPhotosButton.disabled = true;
      try {
        const result = await api("/api/app/connectors/biblio/retry-listing-photos", {
          method: "POST",
          body: JSON.stringify({book_id: selected.book_id, failed_only: true}),
        });
        flash("Unconfirmed photo files queued for " + result.book_id + ". Other previously transferred files will be skipped.");
        await inspectBiblioPhotoTarget();
        await connections();
      } catch (error) {
        state.biblioPhotoError = error.message;
        $("#biblio-photo-inspection").innerHTML = biblioPhotoInspectionHtml();
        flash(error.message, true);
        failedPhotosButton.disabled = false;
      }
    };
  }

  $("#devices").innerHTML = devices.devices.length
    ? devices.devices.map((device) =>
      '<div class="device-row"><div><strong>' + esc(device.name) + '</strong><div class="sub">Version '
      + esc(device.extension_version || "unknown") + " · "
      + (device.last_seen_at ? esc(when(device.last_seen_at)) : "not seen yet")
      + (device.revoked ? " · revoked" : "") + "</div></div>"
      + (device.revoked ? "" : '<button class="btn revoke" data-id="' + device.id + '">Revoke</button>')
      + "</div>"
    ).join("")
    : '<div class="empty">No Chrome browsers paired yet.</div>';

  $$(".revoke").forEach((button) => {
    button.onclick = async () => {
      try {
        await api("/api/app/extension/devices/" + button.dataset.id, { method: "DELETE" });
        await connections();
      } catch (error) {
        flash(error.message, true);
      }
    };
  });

  // Never replace an open form every 2.5 seconds while the user is choosing
  // photos or reviewing a book. Explicit Refresh status remains available.
  return data;
}

function renderEtsyOAuthTools(connector) {
  const active = state.connectorChannel === "etsy";
  $("#etsy-tools").classList.toggle("hidden", !active);
  if (!active) return;
  const callback = connector?.oauth_redirect_uri || "";
  $("#etsy-oauth-help").textContent = callback
    ? "Register this exact redirect URI in the Etsy app: " + callback
    : "Set PUBLIC_APP_URL to the public HTTPS origin before using Etsy OAuth.";
  $("#authorize-etsy").classList.toggle("hidden", !connector?.configured || !callback);
  $("#authorize-etsy").textContent = connector?.operational
    ? "Reauthorize with Etsy"
    : "Authorize with Etsy";
}

$("#connections-refresh").onclick = async () => {
  const button = $("#connections-refresh");
  button.disabled = true;
  try {
    await connections();
    flash("Marketplace status refreshed.");
  } catch (error) {
    flash(error.message, true);
  } finally {
    button.disabled = false;
  }
};
$("#connector-page-back").onclick = () => selectView("connections");
$("#connector-page-refresh").onclick = async () => {
  const button = $("#connector-page-refresh");
  button.disabled = true;
  try { await connections(); flash("Marketplace information refreshed."); }
  catch (error) { flash(error.message, true); }
  finally { button.disabled = false; }
};
$("#connector-page-activity-refresh").onclick = async () => {
  const button = $("#connector-page-activity-refresh");
  button.disabled = true;
  try { await refreshMarketplaceOperations(); }
  catch (error) { flash(error.message, true); }
  finally { button.disabled = false; }
};
$("#connections-inventory").onclick = () => selectView("inventory");
$("#connections-reconcile").onclick = () => selectView("reconcile");

function renderBiblioPauseState(until, configured = true) {
  if (state.biblioPauseTimer) clearTimeout(state.biblioPauseTimer);
  state.biblioPauseTimer = null;
  const expiryMs = until ? Date.parse(until) : NaN;
  const paused = configured && Number.isFinite(expiryMs) && expiryMs > Date.now();
  $("#biblio-upload-pause").classList.toggle("hidden", paused);
  $("#biblio-upload-pause").disabled = !configured;
  $("#biblio-upload-resume").classList.toggle("hidden", !paused);
  $("#biblio-upload-pause-status").textContent = !configured
    ? "Set up BIBLIO before pausing transfers."
    : paused
      ? "BIBLIO transfers are paused until " + when(expiryMs) + "."
      : "BIBLIO transfers are available.";
  if (paused) {
    state.biblioPauseTimer = setTimeout(() => {
      renderBiblioPauseState(null, configured);
      const row = (state.connectors || []).find((c) => c.channel === "biblio");
      if (row) row.biblio_upload_paused_until = null;
    }, Math.max(1000, expiryMs - Date.now() + 1000));
  }
}

async function changeBiblioUploadPause(minutes) {
  const pause = $("#biblio-upload-pause");
  const resume = $("#biblio-upload-resume");
  pause.disabled = true;
  resume.disabled = true;
  $("#biblio-upload-pause-status").textContent = minutes
    ? "Pausing BIBLIO transfers..." : "Resuming BIBLIO transfers...";
  try {
    const result = await api("/api/app/connectors/biblio/upload-pause", {
      method: "PUT",
      body: JSON.stringify({ minutes }),
    });
    const current = (state.connectors || []).find((c) => c.channel === "biblio");
    if (current) current.biblio_upload_paused_until = result.paused_until;
    renderBiblioPauseState(result.paused_until);
  } catch (error) {
    const current = (state.connectors || []).find((c) => c.channel === "biblio");
    renderBiblioPauseState(current?.biblio_upload_paused_until, Boolean(current?.configured));
    flash("Could not change the BIBLIO upload pause: " + error.message, true);
  } finally {
    resume.disabled = false;
    pause.disabled = !((state.connectors || []).find((c) => c.channel === "biblio")?.configured);
  }
}

$("#biblio-upload-pause").onclick = () => changeBiblioUploadPause(60);
$("#biblio-upload-resume").onclick = () => changeBiblioUploadPause(0);

function openConnectorConfig(channel, connector) {
  const schema = connectorSchemas[channel];
  if (!schema) return;
  if (currentConnectorPage() !== channel) {
    return selectView("connector-" + channel).then(() => {
      if (currentConnectorPage() !== channel) return;
      return openConnectorConfig(channel,
        (state.connectors || []).find(row => row.channel === channel));
    });
  }
  state.connectorChannel = channel;
  activateWorkspaceTab("connector", "account");
  $("#connector-config-title").textContent = schema.title;
  $("#connector-config-help").textContent = schema.help;
  const savedValues = connector?.saved_values || {};
  $("#connector-fields").innerHTML = schema.fields.map(([name, label, placeholder, type]) => {
    const value = type === "password" ? "" : (savedValues[name] ?? "");
    if (type === "checkbox") {
      const checked = ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
      return '<label class="checkline"><input name="' + esc(name) + '" type="checkbox" value="true"'
        + (checked ? " checked" : "") + '> ' + esc(label) + '</label>';
    }
    return '<label>' + esc(label) + '<input name="' + esc(name) + '" type="' + esc(type)
      + '" placeholder="' + esc(placeholder) + '" value="' + esc(value) + '"></label>';
  }).join("");
  if (channel === "biblio") {
    const toggles = Array.from(
      $("#connector-fields").querySelectorAll('input[type="checkbox"]')
    );
    toggles.forEach((input) => {
      input.onchange = async () => {
        const wanted = input.checked;
        const name = input.name;
        const caption = name === "auto_sync"
          ? "Automatic uploads after Vinted updates"
          : "Unencrypted FTP fallback";
        toggles.forEach((toggle) => { toggle.disabled = true; });
        $("#connector-config-status").textContent = caption + ": saving...";
        try {
          const response = await api("/api/app/connectors/biblio/preferences", {
            method: "PATCH",
            body: JSON.stringify({ [name]: wanted }),
          });
          if (response[name] !== wanted) throw new Error("Server did not confirm this setting.");
          const current = (state.connectors || []).find((row) => row.channel === "biblio");
          if (current) {
            current.saved_values = {
              ...(current.saved_values || {}),
              [name]: wanted ? "true" : "false",
            };
          }
          $("#connector-config-status").textContent = caption + ": "
            + (wanted ? "On" : "Off") + " - saved. Other connection fields require Save settings. "
            + "Previously queued photo follow-ups may still run.";
        } catch (error) {
          input.checked = !wanted;
          $("#connector-config-status").textContent = "Could not save "
            + caption.toLowerCase() + ": " + error.message;
          flash(error.message, true);
        } finally {
          toggles.forEach((toggle) => { toggle.disabled = false; });
        }
      };
    });
  }
  $("#biblio-tools").classList.toggle("hidden", channel !== "biblio");
  if (channel === "biblio") renderBiblioPauseState(connector?.biblio_upload_paused_until, Boolean(connector?.configured));
  renderEtsyOAuthTools(connector);
  $("#test-connector").classList.toggle("hidden", !schema.test || !connector?.operational);
  $("#remove-connector").classList.toggle("hidden", !connector?.configured);
  $("#connector-config-status").textContent = connector?.configured
    ? "Credentials are stored, but may not have been tested. Leave a secret field blank to keep its saved value."
    : "";
  $("#connector-config").classList.remove("hidden");
  $("#connector-config").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("#close-connector-config").onclick = () => {
  state.connectorChannel = null;
  $("#connector-config").classList.add("hidden");
};

$("#connector-config").onsubmit = async (event) => {
  event.preventDefault();
  const channel = state.connectorChannel;
  if (!channel) return;
  const values = {};
  new FormData(event.currentTarget).forEach((value, key) => {
    if (String(value).trim()) values[key] = String(value).trim();
  });
  (connectorSchemas[channel]?.fields || []).forEach(([name, _label, _placeholder, type]) => {
    if (type === "checkbox" && !(name in values)) values[name] = "false";
  });
  try {
    const saved = await api("/api/app/connectors/" + channel + "/credentials", {
      method: "PUT",
      body: JSON.stringify({ values }),
    });
    $("#connector-config-status").textContent = channel === "etsy" && !saved.operational
      ? "App details saved. Authorize with Etsy next."
      : "Settings saved, but remote access has not been tested. Use Test read access.";
    $("#test-connector").classList.toggle(
      "hidden",
      !connectorSchemas[channel]?.test || !saved.operational,
    );
    flash(channel === "etsy" && !saved.operational
      ? "Etsy app details saved."
      : connectorSchemas[channel].title + " settings saved. Test access before importing.");
    const data = await connections();
    if (state.connectorChannel === channel) {
      renderEtsyOAuthTools(data.connectors.find((row) => row.channel === channel));
    }
    if (state.crossList?.connectChannel === channel && state.crossList?.itemId) {
      const { itemId, sourceListingId } = state.crossList;
      state.crossList.connectChannel = null;
      await selectView("inventory");
      await openCrossList(itemId, sourceListingId || null);
    }
  } catch (error) {
    $("#connector-config-status").textContent = error.message;
  }
};

$("#authorize-etsy").onclick = async () => {
  $("#connector-config-status").textContent = "Opening Etsy authorization…";
  try {
    const result = await api("/api/app/connectors/etsy/oauth/start", { method: "POST" });
    window.location.assign(result.authorization_url);
  } catch (error) {
    $("#connector-config-status").textContent = error.message;
  }
};

$("#remove-connector").onclick = async () => {
  if (!state.connectorChannel) return;
  const label = connectorSchemas[state.connectorChannel]?.title || state.connectorChannel;
  if (!window.confirm("Remove saved " + label + " credentials? "
    + "Existing inventory and history will be kept, but further imports and "
    + "remote operations through this connection will stop until you reconnect.")) return;
  try {
    await api("/api/app/connectors/" + state.connectorChannel + "/credentials", { method: "DELETE" });
    flash("Connector credentials removed.");
    $("#connector-config").classList.add("hidden");
    state.connectorChannel = null;
    await connections();
  } catch (error) {
    flash(error.message, true);
  }
};

$("#test-connector").onclick = () => {
  const channel = state.connectorChannel;
  if (!channel) return;
  $("#connector-config-status").textContent = "Checking marketplace read access…";
  return testMarketplaceConnection(channel, $("#test-connector"));
};

$("#test-biblio").onclick = () => {
  $("#connector-config-status").textContent = "Checking BIBLIO FTP login and directory access…";
  return testMarketplaceConnection("biblio", $("#test-biblio"));
};

function biblioInventoryForm(file, authoritative = false) {
  const form = new FormData();
  form.append("file", file);
  if (authoritative) form.append("authoritative", "true");
  return form;
}

function biblioReconciliationText(result) {
  return (Number(result.matched_clean || 0)) + " the same in both"
    + " · " + Number(result.mismatched || 0) + " with different details"
    + " · " + Number(result.remote_only || 0) + " on BIBLIO only"
    + " · " + Number(result.missing_local || 0) + " in dashboard only";
}

function biblioComparisonHtml(result) {
  const different = (result.mismatch_samples || []).slice(0, 12)
    .map(row => '<li>' + esc(row.book_id) + ': ' + esc((row.fields || []).join(", ")) + '</li>')
    .join("");
  const warnings = Number(result.mismatched || 0) + Number(result.remote_only || 0)
    + Number(result.missing_local || 0);
  return '<div class="biblio-comparison-results">'
    + '<strong>Comparison finished · ' + Number(result.remote_active || 0)
    + ' active books in the BIBLIO file</strong>'
    + '<p>' + esc(biblioReconciliationText(result)) + '</p>'
    + (warnings
      ? '<p>These are differences to review, not automatic errors or proof a photo is missing.</p>'
      : '<p>Book identifiers and compared details match. Photos still need checking on BIBLIO.</p>')
    + (different ? '<details><summary>See books with different details</summary><ul>' + different + '</ul></details>' : "")
    + (result.remote_only_ids?.length
      ? '<details><summary>Books only in the BIBLIO file</summary><p>'
        + esc(result.remote_only_ids.join(", ")) + '</p></details>' : '')
    + (result.missing_local_ids?.length
      ? '<details><summary>Books only in the dashboard</summary><p>'
        + esc(result.missing_local_ids.join(", ")) + '</p></details>' : '')
    + '</div>';
}

const biblioImportInput = $("#biblio-import-file");
if (biblioImportInput) biblioImportInput.onchange = () => {
  state.biblioCompareCheckedFile = null;
  state.biblioCompareResult = null;
  $("#import-biblio").disabled = true;
  $("#biblio-import-advanced").classList.add("hidden");
  $("#biblio-import-advanced").open = false;
  $("#biblio-compare-result").classList.add("hidden");
  $("#biblio-compare-result").textContent = "";
  $("#verify-biblio").disabled = !biblioImportInput.files?.length;
};

$("#verify-biblio").onclick = async () => {
  const file = $("#biblio-import-file").files[0];
  if (!file) return flash("Choose an inventory file downloaded from BIBLIO first.", true);
  const button = $("#verify-biblio");
  const message = $("#biblio-compare-result");
  button.disabled = true;
  $("#import-biblio").disabled = true;
  state.biblioCompareCheckedFile = null;
  state.biblioCompareResult = null;
  message.classList.remove("hidden");
  message.textContent = "Comparing listings…";
  try {
    const result = await api("/api/app/connectors/biblio/verify", {
      method: "POST",
      body: biblioInventoryForm(file),
    });
    state.biblioCompareCheckedFile = file;
    state.biblioCompareResult = result;
    $("#import-biblio").disabled = false;
    $("#biblio-import-advanced").classList.remove("hidden");
    message.innerHTML = biblioComparisonHtml(result);
    await connections();
  } catch (error) {
    message.textContent = "Comparison failed: " + error.message;
    flash(error.message, true);
  } finally {
    button.disabled = false;
  }
};

$("#import-biblio").onclick = async () => {
  const file = $("#biblio-import-file").files[0];
  if (!file || state.biblioCompareCheckedFile !== file) {
    return flash("Compare the selected BIBLIO file before applying it.", true);
  }
  const authoritative = Boolean($("#biblio-import-authoritative")?.checked);
  const message = authoritative
    ? "This changes dashboard listing records using the BIBLIO file. Because you selected COMPLETE inventory, books missing from that file will also be marked inactive locally. This does NOT edit BIBLIO. Continue?"
    : "This imports BIBLIO listing information into your dashboard. Books missing from the file remain unchanged. This does NOT edit BIBLIO. Continue?";
  if (!window.confirm(message)) return;
  const button = $("#import-biblio");
  const resultBox = $("#biblio-compare-result");
  button.disabled = true;
  resultBox.textContent = "Updating dashboard listing records from the selected BIBLIO file…";
  try {
    const result = await api("/api/app/connectors/biblio/import", {
      method: "POST",
      body: biblioInventoryForm(file, authoritative),
    });
    resultBox.innerHTML = '<strong>BIBLIO file applied to the dashboard.</strong>'
      + '<p>' + esc(biblioReconciliationText(result)) + '</p>'
      + '<p>This changed local BIBLIO listing records, not your live BIBLIO account.</p>';
    state.biblioCompareCheckedFile = null;
    state.biblioCompareResult = null;
    $("#biblio-import-advanced").classList.add("hidden");
    $("#biblio-import-advanced").open = false;
    flash("Dashboard listing records updated. No files were sent to BIBLIO.");
    await connections();
  } catch (error) {
    resultBox.textContent = "Could not apply file: " + error.message;
    button.disabled = false;
    flash(error.message, true);
  }
};

async function pair(button) {
  try {
    const result = await api("/api/app/extension/pairings", { method: "POST" });
    const connector = button?.closest(".connector");
    const panel = connector?.querySelector(".pairing-inline");
    const code = connector?.querySelector(".pair-code-inline");
    if (!panel || !code) return flash("Pair code could not be displayed.", true);
    code.textContent = result.code;
    panel.classList.remove("hidden");
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    flash(error.message, true);
  }
}

function diagnosticsSummaryHtml(data) {
  const worker = data?.worker || {};
  const jobs = data?.jobs || [];
  const failedJobs = jobs.filter((row) => row.status === "failed" || row.error).length;
  const connectorRuns = data?.connector_runs || [];
  const failedRuns = connectorRuns.filter((row) => row.status === "error" || row.status === "failed" || row.error).length;
  return '<div class="diagnostics-pills">'
    + '<span>Environment <strong>' + esc(data?.runtime?.environment || "unknown") + '</strong></span>'
    + '<span>Worker <strong>' + esc(worker.healthy ? "healthy" : "unhealthy") + '</strong></span>'
    + '<span>Recent job errors <strong>' + esc(failedJobs) + '</strong></span>'
    + '<span>Connector errors <strong>' + esc(failedRuns) + '</strong></span>'
    + '</div>';
}

function diagnosticsSeverity(value, fallback = "info") {
  const normalized = String(value || "").toLowerCase();
  if (/\b(error|critical|fatal|exception|traceback|failed|failure)\b/.test(normalized)) return "error";
  if (/\b(warn|warning|degraded|retry|retrying)\b/.test(normalized)) return "warning";
  return fallback;
}

function formatDiagnostics(data) {
  const rows = [];
  (data?.logs || []).forEach((row) => {
    rows.push({
      severity: diagnosticsSeverity(row.line),
      text: "[" + (row.source || "server") + "] " + (row.line || ""),
    });
  });
  (data?.jobs || []).slice().reverse().forEach((row) => {
    rows.push({
      severity: row.error ? "error" : diagnosticsSeverity(row.status),
      text: "[job] " + (row.created_at || "") + " " + row.type + " " + row.status
        + (row.error ? " · " + row.error : ""),
    });
  });
  (data?.connector_runs || []).slice().reverse().forEach((row) => {
    rows.push({
      severity: row.error ? "error" : diagnosticsSeverity(row.status),
      text: "[connector] " + (row.started_at || "") + " " + row.channel + "/" + row.type + " " + row.status
        + (row.error ? " · " + row.error : ""),
    });
  });
  state.browserLogs.forEach((row) => {
    rows.push({
      severity: diagnosticsSeverity(row.level),
      text: "[browser] " + row.at + " " + row.level.toUpperCase() + " " + row.event
        + (row.detail ? " · " + row.detail : ""),
    });
  });
  return rows.slice(-700);
}

function renderDiagnosticsRows() {
  const logWindow = $("#diagnostics-log-window");
  if (!logWindow) return;
  const visible = state.diagnosticsRows.filter((row) => state.diagnosticsLevelFilter.has(row.severity));
  if (!visible.length) {
    logWindow.innerHTML = '<div class="diagnostics-log-empty">No matching log entries.</div>';
    return;
  }
  logWindow.innerHTML = visible.map((row) =>
    '<div class="diagnostics-log-line diagnostics-log-' + row.severity + '">'
      + '<span class="diagnostics-log-level">' + esc(row.severity.toUpperCase()) + '</span>'
      + '<span class="diagnostics-log-text">' + esc(row.text) + '</span>'
    + '</div>'
  ).join("");
}

async function refreshDiagnostics() {
  if (!state.diagnosticsDevConsole || state.view !== "settings") return;
  try {
    const data = await api("/api/app/diagnostics/logs?limit=350");
    $("#diagnostics-summary").innerHTML = diagnosticsSummaryHtml(data);
    state.diagnosticsRows = formatDiagnostics(data);
    renderDiagnosticsRows();
    $("#diagnostics-log-window").scrollTop = $("#diagnostics-log-window").scrollHeight;
    $("#diagnostics-live-status").textContent = "Updated " + new Intl.DateTimeFormat(undefined, {hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());
  } catch (error) {
    $("#diagnostics-live-status").textContent = error.message;
  }
}

async function loadDiagnostics() {
  const data = await api("/api/app/diagnostics/status");
  $("#diagnostics-summary").innerHTML = diagnosticsSummaryHtml(data);
  state.diagnosticsDevConsole = Boolean(data.dev_console);
  $("#diagnostics-live").classList.toggle("hidden", !state.diagnosticsDevConsole);
  $("#diagnostics-refresh").classList.toggle("hidden", !state.diagnosticsDevConsole);
  if (state.diagnosticsDevConsole) {
    await refreshDiagnostics();
    if (state.diagnosticsTimer) clearInterval(state.diagnosticsTimer);
    state.diagnosticsTimer = setInterval(refreshDiagnostics, 2500);
  }
}

async function downloadDiagnostics() {
  diagnosticLog("info", "diagnostics.download", "Preparing diagnostics bundle");
  const response = await fetch("/api/app/diagnostics/download", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrf(),
    },
    body: JSON.stringify({ browser_logs: state.browserLogs.slice(-1000) }),
  });
  if (!response.ok) {
    let detail = "Could not download diagnostics";
    try {
      const body = await response.json();
      detail = body.detail || detail;
    } catch {}
    diagnosticLog("error", "diagnostics.download_failed", "HTTP " + response.status);
    throw new Error(detail);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || "reseller-dashboard-diagnostics.zip";
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
  diagnosticLog("info", "diagnostics.download_complete", filename);
}

async function settings() {
  const data = await api("/api/app/settings");
  $("#settings-name").value = data.workspace.name;
  const bookCost = (data.workspace.settings?.default_listing_cost_cents ?? data.workspace.settings?.default_book_cost_cents);
  $("#settings-listing-cost").value = bookCost == null ? "" : (bookCost / 100).toFixed(2);
  $("#settings-bundle-discount").value=Number(data.workspace.settings?.bundle_discount_bps||0)/100;
  renderBillingLock(data.billing);
  $("#delete-workspace-slug").textContent = data.workspace.slug;
  $("#delete-workspace-confirm").value = "";
  $("#billing").innerHTML = data.billing.enabled
    ? '<p>Status: <strong>' + esc(data.billing.status) + '</strong></p><button id="billing-action" class="btn primary">'
      + (data.billing.customer_configured ? "Manage subscription" : "Choose plan") + "</button>"
    : '<p class="muted">Billing is disabled for this installation. This is the normal local/beta configuration.</p>'
      + (data.security.derived_encryption_key
        ? '<p class="muted">Configure APP_ENCRYPTION_KEY before hosting for real customers.</p>'
        : "");
  try {
    await loadDiagnostics();
  } catch (error) {
    $("#diagnostics-summary").innerHTML = '<p class="error">' + esc(error.message) + '</p>';
    diagnosticLog("error", "diagnostics.status_failed", error.message);
  }
  const button = $("#billing-action");
  if (button) {
    button.onclick = async () => {
      try {
        const result = await api(
          data.billing.customer_configured ? "/api/app/billing/portal" : "/api/app/billing/checkout",
          { method: "POST" },
        );
        location.href = result.url;
      } catch (error) {
        flash(error.message, true);
      }
    };
  }
}

$("#diagnostics-refresh").onclick = () => refreshDiagnostics();
$$("[data-diagnostics-level]").forEach((button) => {
  button.onclick = () => {
    const level = button.dataset.diagnosticsLevel;
    if (!["error", "warning", "info"].includes(level)) return;
    if (state.diagnosticsLevelFilter.has(level)) {
      state.diagnosticsLevelFilter.delete(level);
    } else {
      state.diagnosticsLevelFilter.add(level);
    }
    button.classList.toggle("active", state.diagnosticsLevelFilter.has(level));
    button.setAttribute("aria-pressed", state.diagnosticsLevelFilter.has(level) ? "true" : "false");
    renderDiagnosticsRows();
    $("#diagnostics-log-window").scrollTop = $("#diagnostics-log-window").scrollHeight;
  };
});
$("#diagnostics-download").onclick = async () => {
  try {
    await downloadDiagnostics();
    flash("Diagnostics bundle downloaded.");
  } catch (error) {
    flash(error.message, true);
  }
};

$("#delete-workspace").onclick = async () => {
  const expected = state.me?.workspace?.slug || "";
  const confirm = $("#delete-workspace-confirm").value.trim();
  if (!expected || confirm !== expected) {
    return flash("Type the workspace slug exactly before deleting it.", true);
  }
  if (!window.confirm("Permanently delete this workspace and all of its marketplace data?")) return;
  try {
    await api("/api/app/account", {
      method: "DELETE",
      body: JSON.stringify({ confirm }),
    });
    clearListingFeeds();
    state.me = null;
    authScreen("login");
    flash("");
  } catch (error) {
    flash(error.message, true);
  }
};

$("#settings-form").onsubmit = async (event) => {
  event.preventDefault();
  const cost = $("#settings-listing-cost").value.trim();
  if (cost !== "" && (!/^\d+(?:\.\d{1,2})?$/.test(cost) || Number(cost) > 100000))
    return flash("Enter a valid book cost between €0 and €100,000, or leave blank to disable.", true);
  try {
    const result = await api("/api/app/settings", {
      method: "PATCH",
      body: JSON.stringify({
        name: $("#settings-name").value.trim(),
        default_listing_cost_cents: cost === "" ? null : Math.round(Number(cost) * 100),
        bundle_discount_bps: Math.round(Number($("#settings-bundle-discount").value||0)*100),
      }),
    });
    state.me.workspace = result.workspace;
    $("#workspace-name").textContent = result.workspace.name;
    flash("Settings saved.");
  } catch (error) {
    flash(error.message, true);
  }
};

init();


// Mobile-friendly local operations. Never change remote order state.
let sellerWorkflowData = {shipping:[],preparation:[]}, sellerWorkflowSequence = 0;
async function loadSellerWorkflows() {
  const request = ++sellerWorkflowSequence, workspace = state.me?.workspace?.id;
  const data = await api("/api/app/workflows?include_closed=true");
  if (request !== sellerWorkflowSequence || workspace !== state.me?.workspace?.id) return;
  sellerWorkflowData = data;
  const channel=$("#shipping-channel");
  if (channel) {
    const selected=channel.value;
    channel.innerHTML='<option value="">All marketplaces</option>'+[...new Set(data.shipping.map(r=>r.channel))].sort().map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join("");
    channel.value=selected;
    if(channel.selectedIndex<0)channel.selectedIndex=0;
  }
  renderSellerWorkflows();
}
function shippingContents(row) {
  const contents = row.contents || [];
  const notice = row.contents_complete ? "" : '<p class="muted">Complete order contents have not been verified. Check the marketplace order before packing.</p>';
  return '<div class="shipping-contents"><h4>Items to pack</h4>'+notice+
    (contents.length?'<ul>'+contents.map(item=>'<li><strong>'+esc(item.title)+'</strong><span>'+esc(["Qty "+item.quantity,item.sku,item.location||"Location unknown"].filter(Boolean).join(" · "))+'</span></li>').join("")+'</ul>':'')+'</div>';
}
const workflowDrafts = new Map();
function workflowDraftKey(form) { return (state.me?.workspace?.id||"")+":"+form.dataset.workflowKind+":"+form.dataset.id; }
document.addEventListener("input",event=>{
  const form=event.target.closest("[data-workflow-kind]");
  if(form)workflowDrafts.set(workflowDraftKey(form),Object.fromEntries(new FormData(form)));
});
function renderSellerWorkflows() {
  const ships=$("#shipping-workflows"), prep=$("#prep-workflows");
  if (!ships || !prep) return;
  const search=$("#shipping-search").value.toLowerCase(), filter=$("#shipping-filter").value, channel=$("#shipping-channel").value;
  const rows=sellerWorkflowData.shipping.filter(r=>{
    const stage=r.remote_sent?"dispatched":r.stage;
    return (!channel||channel===r.channel)&&(!search||[r.title,r.sku,r.order_id,r.location].join(" ").toLowerCase().includes(search))
      &&(filter==="history"?r.closed:!r.closed&&(!filter||(filter==="todo"?stage!=="dispatched":filter===stage)));
  });
  const opt=(value,label,selected)=>'<option value="'+esc(value)+'"'+(selected===value?' selected':'')+'>'+esc(label)+'</option>';
  const selectedIds = new Set(Array.from(ships.querySelectorAll(".shipping-select:checked"), box=>box.value));
  const expandedIds = new Set(Array.from(ships.querySelectorAll("details[open] [data-workflow-kind=shipping]"), form=>form.dataset.id));
  ships.innerHTML=rows.length?rows.map(r=>{
    const stage=r.remote_sent?"dispatched":r.stage;
    return '<article class="shipping-row"><div class="shipping-row-summary">'+(!r.closed&&!r.remote_sent&&stage!=="dispatched"?'<input type="checkbox" class="shipping-select" value="'+esc(r.id)+'" aria-label="Select '+esc(r.title)+'"'+(selectedIds.has(r.id)?' checked':'')+'>':'<span class="shipping-select-placeholder" aria-hidden="true"></span>')+'<div class="shipping-title"><strong>'+esc(r.title)+'</strong><span class="sub">'+esc([r.channel,r.order_id,r.sku,r.quantity!=null?"Qty "+r.quantity+(["manual","marketplace"].includes(r.quantity_source)?"":" (estimated)"):"Quantity unknown"].filter(Boolean).join(" · "))+'</span></div><span>'+esc(r.location||"—")+'</span><span>'+esc(r.deadline||"No deadline")+'</span><span class="pill">'+esc(r.closed?"Closed":stage==="packed"?"Packed":stage==="dispatched"?"Dispatched":"Pending")+'</span>'+(!r.closed&&stage!=="dispatched"?'<button type="button" class="btn primary" data-quick-workflow="shipping" data-id="'+esc(r.id)+'" data-stage="'+(stage==="packed"?"dispatched":"packed")+'">'+(stage==="packed"?"Dispatch":r.ready?"Pack":"Verify & pack")+'</button>':"")+'</div><details'+(expandedIds.has(r.id)?' open':'')+'><summary>Order details</summary><form class="workflow-card" data-workflow-kind="shipping" data-id="'+esc(r.id)+'"><p><strong>Marketplace:</strong> '+esc(r.lifecycle_status||r.status||"Unknown")+'</p>'
      +shippingContents(r)+(!r.ready&&!r.remote_sent&&stage==="pending"?'<p class="muted">Verify payment and shipping requirements before packing.</p>':'')
      +'<div class="form-grid"><label>Local stage<select name="stage">'+opt("pending","Pending",stage)+opt("packed","Packed",stage)+opt("dispatched","Dispatched",stage)+'</select></label><label>Ship by<input name="deadline" type="date" value="'+esc(r.deadline||"")+'"></label><label>Carrier<input name="carrier" maxlength="100" value="'+esc(r.carrier||"")+'"></label><label>Tracking<input name="tracking" maxlength="200" value="'+esc(r.tracking||"")+'"></label></div><label>Notes<input name="note" maxlength="1000" value="'+esc(r.note||"")+'"></label><div class="actions"><button type="submit" class="btn primary">Save shipping record</button><button class="btn" type="button" data-reseller-action="sale" data-id="'+esc(r.id)+'">Order costs</button></div></form></details></article>';
  }).join(""):'<p class="muted">No matching orders.</p>';
  syncShippingSelection();
  const ps=$("#prep-search").value.toLowerCase(),pc=$("#prep-category").value,pf=$("#prep-filter").value;
  const ready=sellerWorkflowData.preparation.filter(r=>(!pc||r.category===pc)&&(!pf||r.stage===pf)&&(!ps||[r.title,r.sku,r.location].join(" ").toLowerCase().includes(ps)));
  prep.innerHTML=ready.length?ready.map(r=>'<form class="workflow-card" data-workflow-kind="prep" data-id="'+esc(r.id)+'"><h3>'+esc(r.title)+'</h3><p class="muted">'+esc([r.category,r.sku,r.location,"Qty "+r.quantity].filter(Boolean).join(" · "))+'</p><label>Stage<select name="stage">'+opt("inspect","Inspect / clean",r.stage)+(r.category==="bag"?opt("restore","Restoration",r.stage):"")+opt("photograph","Photograph",r.stage)+opt("ready","Ready to list",r.stage)+'</select></label><label>Notes<input name="note" maxlength="1000" value="'+esc(r.note||"")+'"></label><div class="actions"><button class="btn primary" type="submit">Save stage</button>'+(r.category==="bag"?'<button class="btn" type="button" data-reseller-action="item" data-id="'+esc(r.id)+'">Restoration details</button>':'')+'</div></form>').join(""):'<p class="muted">No matching unlisted physical stock.</p>';
  for(const form of [...ships.querySelectorAll("[data-workflow-kind]"),...prep.querySelectorAll("[data-workflow-kind]")]){
    const draft=workflowDrafts.get(workflowDraftKey(form));
    if(!draft)continue;
    for(const [key,value] of Object.entries(draft)){
      const field=form.elements.namedItem(key);
      if(field)field.value=value;
    }
  }
}
async function openSellerWorkflow(mode,id) {
  if (mode==="review") {
    await selectView("listings",{tab:"review"});
    if (id) await loadListingHistory(id);
    return;
  }
  const group=mode==="shipping"?"sales":"inventory";
  await selectView(group,{tab:mode});
  if (id) {
    const filter=$(mode==="shipping"?"#shipping-filter":"#prep-filter");
    filter.value=""; $(mode==="shipping"?"#shipping-search":"#prep-search").value="";
    $(mode==="shipping"?"#shipping-channel":"#prep-category").value="";
    renderSellerWorkflows();
    const target=document.querySelector('[data-workflow-kind="'+mode+'"][data-id="'+CSS.escape(id)+'"]');
    if(target?.closest("details"))target.closest("details").open=true;
    target?.scrollIntoView({block:"start",behavior:"smooth"});
  }
}
function syncShippingSelection() {
  const boxes = $$(".shipping-select");
  const selected = boxes.filter(box=>box.checked).length;
  const count = $("#shipping-selection-count");
  if (count) count.textContent = selected + " selected";
  const all = $("#shipping-select-all");
  if (all) { all.disabled = !boxes.length; all.checked = Boolean(boxes.length) && selected === boxes.length; all.indeterminate = selected > 0 && selected < boxes.length; }
  $$("[data-shipping-batch]").forEach(button=>{button.disabled = selected === 0;});
}
$("#shipping-select-all")?.addEventListener("change", event=>{
  $$(".shipping-select").forEach(box=>{box.checked=event.target.checked;});
  syncShippingSelection();
});
document.addEventListener("change",e=>{if(e.target.matches(".shipping-select"))syncShippingSelection();});
document.addEventListener("input",e=>{
  if (["shipping-search","shipping-filter","shipping-channel","prep-search","prep-filter","prep-category"].includes(e.target.id)) renderSellerWorkflows();
});
document.addEventListener("click",async e=>{
  const open=e.target.closest("[data-workflow-open]"), snooze=e.target.closest("[data-snooze-task]"), quick=e.target.closest("[data-quick-workflow]"), batch=e.target.closest("[data-shipping-batch]"),dismiss=e.target.closest("[data-dismiss-task]");
  try {
    if(open)await openSellerWorkflow(open.dataset.workflowOpen);
    if(dismiss){await api("/api/app/workflows/dismiss/"+encodeURIComponent(dismiss.dataset.dismissTask),{method:"PUT",body:"{}"});await today();}
    if(quick||batch){
      const stage=quick?.dataset.stage||batch.dataset.shippingBatch,kind=quick?.dataset.quickWorkflow||"shipping";
      const ids=quick?[quick.dataset.id]:$$(".shipping-select:checked").map(e=>e.value);
      if(!ids.length)return flash("Select orders first.",true);
      if(ids.some(id=>workflowDrafts.has((state.me?.workspace?.id||"")+":"+kind+":"+id)))return flash("Save the edited workflow records before changing their stage.",true);
      if(kind==="shipping"&&!window.confirm(stage==="dispatched"?"Confirm physical dispatch of "+ids.length+" order(s).":"Confirm payment and packing of "+ids.length+" order(s)."))return;
      const button=quick||batch;button.disabled=true;
      try{await api(batch?"/api/app/workflows/shipping/batch":"/api/app/workflows/"+kind+"/"+encodeURIComponent(ids[0]),{method:batch?"POST":"PUT",body:JSON.stringify({stage,confirm:true,...(batch?{ids}:{} )})});if(state.view==="today")await today();else await loadSellerWorkflows();}finally{button.disabled=false;}
    }
    if(snooze) {
      snooze.disabled=true;
      await api("/api/app/workflows/snooze/"+encodeURIComponent(snooze.dataset.snoozeTask),{method:"PUT",body:JSON.stringify({days:1})});
      await today();
    }
  } catch(error) {flash(error.message,true); if(snooze)snooze.disabled=false;}
});
document.addEventListener("submit",async e=>{
  const form=e.target,kind=form.dataset?.workflowKind;
  if(!kind)return;
  e.preventDefault();
  const values=Object.fromEntries(new FormData(form)),button=form.querySelector('button[type="submit"]');
  if(kind==="shipping"&&values.stage==="packed")values.confirm=window.confirm("Confirm payment and packing.");
  if(kind==="shipping"&&values.stage==="packed"&&!values.confirm)return;
  if(kind==="shipping"&&values.stage==="dispatched"){
    if(!window.confirm("Confirm that the package was physically dispatched. This is a local record only."))return;
    values.confirm=true;
  }
  button.disabled=true;
  try {
    await api("/api/app/workflows/"+kind+"/"+encodeURIComponent(form.dataset.id),{method:"PUT",body:JSON.stringify(values)});
    workflowDrafts.delete(workflowDraftKey(form));
    await loadSellerWorkflows();flash("Local workflow updated.");
  } catch(error){flash(error.message,true);}finally{button.disabled=false;}
});
