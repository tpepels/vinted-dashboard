const $ = selector => document.querySelector(selector);
const send = payload => chrome.runtime.sendMessage(payload);

function show(text, error = false) {
  $("#status").textContent = text;
  $("#status").className = "status" + (error ? " error" : "");
}

function localDateTime(value) {
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return "—";
  return new Intl.DateTimeFormat(undefined,{
    year:"2-digit",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hourCycle:"h23",
  }).format(date);
}

function pausedUntil(status) {
  const until = Math.max(Number(status?.api_cooldown_until || 0),Number(status?.page_cooldown_until || 0),Number(status?.vinted_cooldown_until || 0));
  return until > Date.now() ? localDateTime(until) : null;
}

function syncDetails(status) {
  const panel = $("#sync-details");
  const text = $("#detail-info");
  const pending = Number(status.detail_pending ?? status.detail_deferred ?? 0);
  const enriched = Number(status.detail_enriched || 0);
  const paused = pausedUntil(status);
  const notes = [];
  if (Number.isFinite(status.age_known)&&Number.isFinite(status.age_total)) {
    notes.push(status.age_known+" of "+status.age_total+" published listings have a known posting age.");
    if(status.age_restored>0)notes.push(status.age_restored+" ages recovered from dashboard history.");
  }
  if (pending > 0) {
    notes.push(pending + " listings still need optional details checked on Vinted. "
      + "Your basic listing update has already been sent. "
      + "The bridge checks up to "+(status.detail_budget>3?status.detail_budget:"three")+" additional listings per update.");
  }
  if (enriched > 0) notes.push("Extra details checked for " + enriched + " listings in the last update.");
  if (paused) notes.push("Vinted access was limited. All checks are paused until " + paused + ".");
  const unread = Number(status.age_scan_failed || 0);
  if (unread) notes.push(unread + " older listing dates could not be checked.");
  panel.classList.toggle("hidden", notes.length === 0);
  text.textContent = notes.join(" ");
}

async function refresh() {
  const response = await send({type:"status"});
  $("#pair").classList.toggle("hidden", !!response.paired);
  $("#paired").classList.toggle("hidden", !response.paired);
  const version = chrome.runtime.getManifest().version;
  $("#bridge-version").textContent = "Chrome Bridge v" + version;
  if (!response.paired) {
    $("#sync-details").classList.add("hidden");
    return show("Not connected. Enter the pairing code shown in your dashboard.");
  }
  const status = response.status || {};
  const recovery = $("#accelerated-age-recovery");
  recovery.checked = response.accelerated_age_recovery === true;
  recovery.disabled = response.manualSyncProgress?.state === "running";
  const last = status.at ? localDateTime(status.at) : null;
  const paused = pausedUntil(status);
  $("#sync").disabled = response.manualSyncProgress?.state === "running" || Boolean(paused) || Number(response.next_sync_at||0)>Date.now();
  if (response.manualSyncProgress?.state === "running") {
    show("Checking Vinted for changes… Keep the browser running. You can reopen this popup to check progress.");
  } else if (status.ok === false) {
    show("Last update failed. " + (status.error || "Could not check Vinted."), true);
    $("#diagnostics").open = true;
  } else if (status.ok === true && last) {
    const count = Number(status.listings || 0);
    const summary = count + " Vinted listing" + (count === 1 ? "" : "s") + " synced";
    show(summary + "\nLast checked: " + last
      + (paused ? "\nAll checks paused until " + paused : Number(response.next_sync_at||0)>Date.now() ? "\nNext check available: " + localDateTime(response.next_sync_at) : ""));
  } else if (response.vinted_tab_open === false) {
    show("Automatic Vinted checks run every two hours while Chrome is running. You can also check now.");
  } else {
    show("Connected to " + (response.workspace || "your dashboard") + ". No update yet.");
  }
  syncDetails(status);
  if ($("#diagnostics").open) await loadDiagnostics();
  if (response.error) {
    // Cached status may still be usable, but we could not check the server.
    show("Cannot reach the dashboard right now. Last saved update: "
      + (last || "none") + ".", true);
  }
}

$("#pair-btn").onclick = async () => {
  show("Connecting browser…");
  const response = await send({type:"pair", code:$("#code").value});
  if (response?.ok === false || response?.error) {
    return show(response.error || "Could not connect browser.", true);
  }
  await refresh();
};

$("#sync").onclick = async () => {
  const button = $("#sync");
  button.disabled = true;
  show("Checking Vinted for changes…");
  try {
    const response = await send({type:"sync-now"});
    if (!response?.ok) return show(response?.error || "Could not start Vinted sync.", true);
    await refresh();
    const startedAt = Date.now();
    // Poll the short-lived status response; never wait for the collection on
    // a single Chrome message channel. Closing the popup does not cancel it.
    while (Date.now() - startedAt < 12 * 60 * 1000) {
      const reply = await send({type:"sync-progress"});
      if (reply?.progress?.state === "done") {
        await refresh();
        if (!reply.progress.result?.ok) $("#diagnostics").open = true;
        if(reply.progress.result?.sync_skipped_for_api_cooldown||reply.progress.result?.sync_skipped_for_interval) show("Next check available: "+localDateTime(reply.progress.result.next_sync_at));
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } catch (error) {
    show("Could not check Vinted: " + String(error?.message || error), true);
  } finally {
    await refresh();
    if ($("#diagnostics").open) await loadDiagnostics();
  }
};

$("#accelerated-age-recovery").onchange = async () => {
  const control = $("#accelerated-age-recovery");
  const response = await send({type:"set-accelerated-age-recovery",enabled:control.checked});
  if(!response?.ok)show(response?.error||"Could not change recovery mode.",true);
  await refresh();
};

$("#dashboard").onclick = async () => {
  const response = await send({type:"status"});
  chrome.tabs.create({url:response.apiOrigin});
};

$("#unpair").onclick = async () => {
  await send({type:"unpair"});
  await refresh();
};

async function loadDiagnostics() {
  const area = $("#diagnostic-console");
  try {
    const response = await send({type:"diagnostics"});
    if (!response?.ok) throw new Error(response?.error || "Diagnostic log unavailable.");
    const lines = Array.isArray(response.lines) ? response.lines : [];
    area.value = lines.join("\n") || "No diagnostic entries yet.";
    area.scrollTop = area.scrollHeight;
    $("#diagnostic-feedback").textContent = lines.length + " entries (last 160 kept locally).";
  } catch (error) {
    $("#diagnostic-feedback").textContent = "Could not load log: " + String(error?.message || error);
  }
}
$("#diagnostics").addEventListener("toggle", () => {
  if ($("#diagnostics").open) loadDiagnostics();
});
$("#refresh-logs").onclick = loadDiagnostics;
$("#copy-logs").onclick = async () => {
  const area = $("#diagnostic-console");
  try {
    await navigator.clipboard.writeText(area.value);
    $("#diagnostic-feedback").textContent = "Log copied.";
  } catch {
    area.focus();
    area.select();
    $("#diagnostic-feedback").textContent = document.execCommand("copy")
      ? "Log copied." : "Select the text above and copy it manually.";
  }
};
$("#clear-logs").onclick = async () => {
  try {
    const result = await send({type:"diagnostics-clear"});
    if (!result?.ok) throw new Error(result?.error || "Clear failed.");
    await loadDiagnostics();
  } catch (error) {
    $("#diagnostic-feedback").textContent = "Could not clear log: " + String(error?.message || error);
  }
};


refresh();
