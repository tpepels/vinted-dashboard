"use strict";
/* Guard primary task language and avoid bringing back redundant headings.
 * Pure HTML/JS assertions complement the responsive browser tests.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const html = fs.readFileSync("app/product_static/index.html", "utf8");
const app = fs.readFileSync("app/product_static/app.js", "utf8");

assert.match(html, /id="reconcile-disclosure"[^>]*><summary>Match stock and orders<\/summary>/);
assert.doesNotMatch(html, /data-workspace-tab="match">/);
assert.match(html, /data-view="sourcing">Sourcing<\/button>/);
assert.match(html, /data-view="finance">Finances<\/button>/);
assert.match(html, /data-view="connections">Marketplaces<\/button>/);
assert.match(html, /data-workspace-tab="tasks">To do<\/button>/);
assert.match(html, /data-workspace-tab="suggestions">Possible matches<\/button>/);
assert.doesNotMatch(html, /COMMAND CENTER|today-command|id="today-focus-title"/);
assert.doesNotMatch(html, /YOUR SALES CHANNELS|connections-intro-copy/);
assert.match(html, /id="today-work-count"/);
assert.match(html, /id="connection-health-summary"/);
assert.match(html, /id="connector-page-activity"/);
assert.match(html, /id="listings-insights-panel"[^>]*><summary>Listing statistics<\/summary>/);
assert.doesNotMatch(html, /data-workspace-tab="insights">/);
console.log("Simplified navigation and single-level task headings: PASS");
