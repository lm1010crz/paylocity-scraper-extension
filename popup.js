const DEFAULTS = {
  tableCss: "table",
  rowCss: "tbody tr",
  cellCss: "td, th",
  allFrames: true,
  includeHeader: true,
  trimText: true
};

const $ = (id) => document.getElementById(id);
const els = {
  tableCss: $("tableCss"),
  rowCss: $("rowCss"),
  cellCss: $("cellCss"),
  allFrames: $("allFrames"),
  includeHeader: $("includeHeader"),
  trimText: $("trimText"),
  detectBtn: $("detectBtn"),
  scrapeBtn: $("scrapeBtn"),
  status: $("status"),
  pageUrl: $("pageUrl"),
  detect: $("detect"),
  detectList: $("detectList"),
  preview: $("preview"),
  previewMeta: $("previewMeta"),
  previewTable: $("previewTable"),
  copyTsvBtn: $("copyTsvBtn"),
  downloadCsvBtn: $("downloadCsvBtn"),
  downloadJsonBtn: $("downloadJsonBtn")
};

let lastRows = [];

init();

async function init() {
  const stored = await chrome.storage.local.get(["scraperPrefs"]);
  const prefs = { ...DEFAULTS, ...(stored.scraperPrefs || {}) };
  els.tableCss.value = prefs.tableCss;
  els.rowCss.value = prefs.rowCss;
  els.cellCss.value = prefs.cellCss;
  els.allFrames.checked = !!prefs.allFrames;
  els.includeHeader.checked = !!prefs.includeHeader;
  els.trimText.checked = !!prefs.trimText;

  const tab = await activeTab();
  els.pageUrl.textContent = tab?.url || "";

  els.detectBtn.addEventListener("click", onDetect);
  els.scrapeBtn.addEventListener("click", onScrape);
  els.copyTsvBtn.addEventListener("click", onCopyTsv);
  els.downloadCsvBtn.addEventListener("click", () => onDownload("csv"));
  els.downloadJsonBtn.addEventListener("click", () => onDownload("json"));

  for (const btn of document.querySelectorAll(".preset")) {
    btn.addEventListener("click", () => {
      els.tableCss.value = btn.dataset.table;
      els.rowCss.value = btn.dataset.row;
      els.cellCss.value = btn.dataset.cell;
      savePrefs();
    });
  }

  for (const id of ["tableCss", "rowCss", "cellCss"]) {
    els[id].addEventListener("change", savePrefs);
    els[id].addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        onScrape();
      }
    });
  }
  for (const id of ["allFrames", "includeHeader", "trimText"]) {
    els[id].addEventListener("change", savePrefs);
  }
}

function savePrefs() {
  chrome.storage.local.set({
    scraperPrefs: {
      tableCss: els.tableCss.value,
      rowCss: els.rowCss.value,
      cellCss: els.cellCss.value,
      allFrames: els.allFrames.checked,
      includeHeader: els.includeHeader.checked,
      trimText: els.trimText.checked
    }
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function setStatus(msg, kind) {
  els.status.textContent = msg || "";
  els.status.className = "status" + (kind ? " " + kind : "");
}

async function onDetect() {
  setStatus("Detecting tables…");
  els.detect.classList.add("hidden");
  els.detectList.innerHTML = "";

  const tab = await activeTab();
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: els.allFrames.checked },
      func: detectTablesInPage
    });
    const merged = [];
    for (const r of results || []) {
      if (Array.isArray(r.result)) {
        for (const item of r.result) merged.push({ ...item, frameId: r.frameId });
      }
    }
    if (!merged.length) {
      setStatus("No tables found on page.", "error");
      return;
    }
    renderDetect(merged);
    setStatus(`Found ${merged.length} table candidate(s).`, "ok");
  } catch (e) {
    setStatus("Detect failed: " + (e.message || e), "error");
  }
}

function renderDetect(items) {
  els.detect.classList.remove("hidden");
  for (const it of items) {
    const li = document.createElement("li");
    const frame = it.frameId ? ` [frame ${it.frameId}]` : "";
    li.textContent = `${it.tableSelector}  ·  ${it.rowCount} rows · ${it.colCount} cols${frame}`;
    li.title = "Click to fill selectors";
    li.addEventListener("click", () => {
      els.tableCss.value = it.tableSelector;
      els.rowCss.value = it.rowSelector;
      els.cellCss.value = it.cellSelector;
      savePrefs();
      setStatus("Selectors filled from detected table.", "ok");
    });
    els.detectList.appendChild(li);
  }
}

async function onScrape() {
  setStatus("Scraping…");
  els.preview.classList.add("hidden");
  lastRows = [];

  const tableCss = els.tableCss.value.trim() || DEFAULTS.tableCss;
  const rowCss = els.rowCss.value.trim() || DEFAULTS.rowCss;
  const cellCss = els.cellCss.value.trim() || DEFAULTS.cellCss;
  const opts = {
    includeHeader: els.includeHeader.checked,
    trimText: els.trimText.checked
  };

  const tab = await activeTab();
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: els.allFrames.checked },
      func: scrapeInPage,
      args: [tableCss, rowCss, cellCss, opts]
    });
    const allRows = [];
    for (const r of results || []) {
      if (Array.isArray(r.result)) allRows.push(...r.result);
    }
    if (!allRows.length) {
      setStatus("No rows matched. Try Auto-detect or adjust selectors.", "error");
      return;
    }
    lastRows = allRows;
    renderPreview(allRows);
    setStatus(`Scraped ${allRows.length} rows.`, "ok");
  } catch (e) {
    setStatus("Scrape failed: " + (e.message || e), "error");
  }
}

function renderPreview(rows) {
  els.preview.classList.remove("hidden");
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  els.previewMeta.textContent = `${rows.length} rows × ${cols} cols (showing first 30)`;
  const head = rows[0] || [];
  const body = rows.slice(1, 31);

  let html = "<thead><tr>";
  for (let i = 0; i < cols; i++) {
    html += `<th>${escapeHtml(head[i] || "")}</th>`;
  }
  html += "</tr></thead><tbody>";
  for (const r of body) {
    html += "<tr>";
    for (let i = 0; i < cols; i++) html += `<td>${escapeHtml(r[i] || "")}</td>`;
    html += "</tr>";
  }
  html += "</tbody>";
  els.previewTable.innerHTML = html;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

async function onCopyTsv() {
  if (!lastRows.length) {
    setStatus("Nothing to copy — scrape first.", "error");
    return;
  }
  const tsv = lastRows.map((r) =>
    r.map((c) => String(c).replace(/\t/g, " ").replace(/\r?\n/g, " ")).join("\t")
  ).join("\r\n");
  try {
    await navigator.clipboard.writeText(tsv);
    setStatus(`Copied ${lastRows.length} rows as TSV — paste into Excel.`, "ok");
  } catch (e) {
    if (fallbackCopy(tsv)) {
      setStatus(`Copied ${lastRows.length} rows as TSV — paste into Excel.`, "ok");
    } else {
      setStatus("Copy failed: " + (e.message || e), "error");
    }
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

function onDownload(kind) {
  if (!lastRows.length) {
    setStatus("Nothing to export — scrape first.", "error");
    return;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  let content, mime, ext;
  if (kind === "json") {
    content = JSON.stringify(lastRows, null, 2);
    mime = "application/json";
    ext = "json";
  } else {
    content = "﻿" + lastRows.map(rowToCsv).join("\r\n");
    mime = "text/csv;charset=utf-8";
    ext = "csv";
  }
  const filename = `paylocity-timecard-${stamp}.${ext}`;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);

  setStatus(`Exported ${lastRows.length} rows → ${filename}`, "ok");
}

function rowToCsv(row) {
  return row.map((cell) => {
    const s = String(cell ?? "");
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }).join(",");
}

// ---- Injected page-side functions ----

function scrapeInPage(tableCss, rowCss, cellCss, opts) {
  const out = [];
  const tables = document.querySelectorAll(tableCss);
  for (const tbl of tables) {
    const rows = tbl.querySelectorAll(rowCss);
    for (const r of rows) {
      const cells = r.querySelectorAll(cellCss);
      const row = [];
      for (const c of cells) {
        if (!opts.includeHeader && c.tagName === "TH") continue;
        let txt = c.innerText || c.textContent || "";
        if (opts.trimText) txt = txt.replace(/\s+/g, " ").trim();
        row.push(txt);
      }
      if (row.length) out.push(row);
    }
  }
  return out;
}

function detectTablesInPage() {
  const candidates = [
    "table",
    "[role=grid]",
    "[role=table]",
    ".k-grid",
    ".ag-root",
    ".timecard-grid",
    ".timecard-table"
  ];
  const seen = new Set();
  const out = [];
  for (const sel of candidates) {
    const nodes = document.querySelectorAll(sel);
    for (const n of nodes) {
      if (seen.has(n)) continue;
      seen.add(n);

      let rowSelector = "tbody tr, tr";
      let cellSelector = "td, th";
      if (n.matches("[role=grid], [role=table]")) {
        rowSelector = "[role=row]";
        cellSelector = "[role=gridcell], [role=columnheader]";
      } else if (n.classList.contains("k-grid")) {
        rowSelector = ".k-grid-content tr, tbody tr";
        cellSelector = "td";
      } else if (n.classList.contains("ag-root")) {
        rowSelector = ".ag-row";
        cellSelector = ".ag-cell, .ag-header-cell";
      }

      const rows = n.querySelectorAll(rowSelector);
      if (!rows.length) continue;
      let cols = 0;
      for (const r of rows) {
        const c = r.querySelectorAll(cellSelector).length;
        if (c > cols) cols = c;
      }
      if (cols === 0) continue;

      out.push({
        tableSelector: cssPathFor(n) || sel,
        rowSelector,
        cellSelector,
        rowCount: rows.length,
        colCount: cols
      });
    }
  }
  return out;

  function cssPathFor(el) {
    if (!(el instanceof Element)) return null;
    if (el.id) return `#${cssEscape(el.id)}`;
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 5) {
      let part = cur.tagName.toLowerCase();
      if (cur.classList.length) {
        const cls = [...cur.classList].slice(0, 2).map(cssEscape).join(".");
        if (cls) part += "." + cls;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sibs = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (sibs.length > 1) {
          const idx = sibs.indexOf(cur) + 1;
          part += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(part);
      if (cur.id) {
        parts[0] = `#${cssEscape(cur.id)}`;
        break;
      }
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(" > ");
  }

  function cssEscape(s) {
    if (window.CSS && CSS.escape) return CSS.escape(s);
    return String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }
}
