"use strict";

/*
 * Thin browser glue for the Rust/WASM core (see src/*.rs).
 *
 * All study-plan logic, filtering, persistence serialization and HTML
 * rendering live in Rust. This file only:
 *   1. loads the wasm module,
 *   2. wires DOM events to wasm calls,
 *   3. mirrors state into localStorage,
 *   4. feeds the SheetJS exporter with data produced by Rust.
 */

const STORAGE_KEY = "study-tracker-v3";
const VIEW_KEY = STORAGE_KEY + ":view";
const $ = (sel) => document.querySelector(sel);

let wasm = null;

/* apply the persisted view synchronously, before the wasm boots */
try {
  const savedView = localStorage.getItem(VIEW_KEY);
  if (savedView === "table" || savedView === "calendar") {
    const p = document.getElementById("planPanel");
    if (p) p.dataset.view = savedView;
  }
} catch (e) {
  /* storage unavailable */
}

/* ---------- wasm string helpers ---------- */

function outStr() {
  const len = wasm.out_len();
  if (!len) return "";
  const ptr = wasm.out_ptr();
  return new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, ptr, len));
}

function writeString(str) {
  const bytes = new TextEncoder().encode(str);
  if (!bytes.length) return { ptr: 0, len: 0 };
  const ptr = wasm.alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  return { ptr, len: bytes.length };
}

function callWithStr(fn, str) {
  const { ptr, len } = writeString(str);
  fn(ptr, len);
  if (len) wasm.dealloc(ptr, len);
}

/* ---------- rendering ---------- */

function renderRows() {
  wasm.render_rows();
  $("#rows").innerHTML = outStr();
  renderCalendar();
}

function renderSummary() {
  wasm.render_summary();
  $("#summaryTable").innerHTML = outStr();
}

function renderStats() {
  wasm.stats_json();
  const st = JSON.parse(outStr());
  $("#statTotal").textContent = st.total;
  $("#statDone").textContent = st.done;
  $("#statDoing").textContent = st.doing;
  $("#statTodo").textContent = st.todo;
  $("#ringPct").textContent = st.pct + "%";
  $("#overallBar").style.width = st.pct + "%";
  $("#ringFill").style.strokeDashoffset = String(389.6 - (389.6 * st.pct) / 100);
}

function renderAll() {
  renderRows();
  renderSummary();
  renderStats();
}

/* ---------- calendar view (projects the visible rows into 5 day columns) ---------- */

function renderCalendar() {
  const cal = $("#calendar");
  if (!cal) return;
  try {
    const rows = Array.from(document.querySelectorAll("#rows .row"));
    if (!rows.length) {
      const empty = document.querySelector("#rows .empty-state");
      cal.innerHTML = "";
      if (empty) {
        const wrap = document.createElement("div");
        wrap.className = "cal-empty";
        wrap.appendChild(empty.cloneNode(true));
        cal.appendChild(wrap);
      }
      return;
    }
    const byDay = {};
    rows.forEach((r) => {
      const badge = r.querySelector(".day-badge");
      const m = badge ? badge.textContent.match(/\d+/) : null;
      const day = m ? Number(m[0]) : 1;
      (byDay[day] || (byDay[day] = [])).push(r);
    });
    cal.innerHTML = "";
    for (let d = 1; d <= 5; d++) {
      const list = byDay[d] || [];
      const col = document.createElement("div");
      col.className = "cal-day" + (list.length ? "" : " is-empty");
      col.dataset.day = String(d);

      const head = document.createElement("div");
      head.className = "cal-head";
      const name = document.createElement("b");
      name.textContent = "اليوم " + d;
      const count = document.createElement("span");
      count.className = "cal-count";
      count.textContent = list.length ? list.length + " مواضيع" : "مخفية";
      head.append(name, count);

      const body = document.createElement("div");
      body.className = "cal-body";
      list.forEach((r) => body.appendChild(buildCalCard(r)));

      col.append(head, body);
      cal.appendChild(col);
    }
  } catch (err) {
    /* calendar is a convenience view — never break the table */
    console.error(err);
  }
}

function buildCalCard(row) {
  const card = document.createElement("div");
  const sysCls = row.classList.contains("sys-cardio")
    ? "cardio"
    : row.classList.contains("sys-pulm")
      ? "pulm"
      : "hema";
  let extra = "";
  if (row.classList.contains("is-done")) extra = " is-done";
  else if (row.classList.contains("is-doing")) extra = " is-doing";
  card.className = "cal-card sys-" + sysCls + extra;
  card.dataset.id = row.dataset.id || "";
  card.dataset.topic = row.dataset.topic || "";
  card.style.animationDelay = row.style.animationDelay || "0ms";

  const badge = row.querySelector(".sys-badge");
  if (badge) card.appendChild(badge.cloneNode(true));

  const topic = document.createElement("span");
  topic.className = "cal-topic";
  topic.textContent = row.dataset.topic || "";
  card.appendChild(topic);

  const meta = document.createElement("div");
  meta.className = "cal-meta";
  const order = row.querySelector(".order");
  if (order) meta.appendChild(order.cloneNode(true));
  const statusWrap = document.createElement("span");
  statusWrap.className = "cal-status";
  const sel = row.querySelector(".status-select");
  if (sel) statusWrap.appendChild(sel.cloneNode(true));
  meta.appendChild(statusWrap);
  card.appendChild(meta);

  const noteInput = row.querySelector(".notes-input");
  if (noteInput && noteInput.value) {
    const note = document.createElement("span");
    note.className = "cal-note";
    note.textContent = "📝 " + noteInput.value;
    card.appendChild(note);
  }
  return card;
}

/* ---------- table ⇄ calendar toggle ---------- */

function currentView() {
  const panel = $("#planPanel");
  return panel && panel.dataset.view === "table" ? "table" : "calendar";
}

function setView(view, persist) {
  const panel = $("#planPanel");
  if (!panel) return;
  panel.dataset.view = view;
  document.querySelectorAll(".view-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === view);
  });
  const title = $("#planTitle");
  if (title) title.textContent = view === "calendar" ? "تقويم المذاكرة" : "جدول المذاكرة";
  if (view === "calendar") renderCalendar();
  if (persist) {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch (e) {
      /* storage unavailable */
    }
  }
}

/* ---------- persistence ---------- */

function saveState() {
  wasm.serialize_state();
  try {
    localStorage.setItem(STORAGE_KEY, outStr());
  } catch (e) {
    /* storage unavailable */
  }
}

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) callWithStr((p, l) => wasm.deserialize_state(p, l), saved);
  } catch (e) {
    /* ignore corrupt storage */
  }
}

/* ---------- ui helpers ---------- */

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 2400);
}

/* ---------- events ---------- */

function handleStatusChange(e) {
  const sel = e.target.closest(".status-select");
  if (!sel) return;
  const holder = sel.closest("[data-id]");
  if (!holder) return;
  const id = Number(holder.dataset.id);
  const topic = holder.dataset.topic || "";
  const code = Number(sel.value);
  wasm.set_status(id, code);
  renderAll();
  saveState();
  if (code === 2) toast("✅ " + topic + " — مكتمل");
  else if (code === 1) toast("⏳ " + topic + " — جاري");
}

function bindEvents() {
  $("#rows").addEventListener("change", handleStatusChange);
  $("#calendar").addEventListener("change", handleStatusChange);

  $("#rows").addEventListener("input", (e) => {
    const inp = e.target.closest(".notes-input");
    if (!inp) return;
    const id = Number(inp.closest(".row").dataset.id);
    callWithStr((p, l) => wasm.set_note(id, p, l), inp.value);
    saveState();
  });

  $("#searchInput").addEventListener("input", (e) => {
    callWithStr((p, l) => wasm.set_search(p, l), e.target.value);
    renderRows();
  });

  $("#systemChips").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#systemChips .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    wasm.set_filter_system(Number(chip.dataset.sys));
    renderRows();
  });

  $("#dayFilter").addEventListener("change", (e) => {
    wasm.set_filter_day(Number(e.target.value));
    renderRows();
  });

  $("#statusFilter").addEventListener("change", (e) => {
    wasm.set_filter_status(Number(e.target.value));
    renderRows();
  });

  $("#resetBtn").addEventListener("click", () => {
    if (!confirm("هل تريد إعادة تعيين كل الحالات والملاحظات إلى الوضع الافتراضي؟")) return;
    wasm.reset_all();
    renderAll();
    saveState();
    toast("تمت إعادة التعيين ✨");
  });

  $("#exportBtn").addEventListener("click", () => exportExcel());

  const savedTheme = localStorage.getItem(STORAGE_KEY + ":theme");
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  $("#themeBtn").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme;
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem(STORAGE_KEY + ":theme", next);
  });

  document.querySelectorAll(".view-btn").forEach((btn) => {
    btn.addEventListener("click", () => setView(btn.dataset.view, true));
  });
}

/* ---------- excel export (SheetJS glue; data comes from Rust) ---------- */

function exportExcel() {
  if (typeof XLSX === "undefined") {
    toast("مكتبة التصدير غير متاحة");
    return;
  }
  wasm.export_json();
  const data = JSON.parse(outStr());

  const s1 = [
    ["خطة المذاكرة المرتبة - Cardiology & HTN, Pulmonary, Hematology"],
    ["#", "القسم (System)", "ترتيب المذاكرة", "الموضوع (Topic)", "الحالة (Status)", "اليوم المقترح", "ملاحظات (Notes)"],
    ...data.rows,
  ];

  const lastRow = data.rows.length + 2;
  const cell = (f, v, z) => ({ t: typeof v === "number" ? "n" : "s", v, f, ...(z ? { z } : {}) });
  const s2 = [
    ["ملخص إنجاز المذاكرة"],
    ["القسم", "إجمالي المواضيع", "مكتمل", "المتبقي", "نسبة الإنجاز"],
  ];
  data.summary.forEach((row, i) => {
    const name = row[0];
    const total = row[1];
    const done = row[2];
    const remaining = row[3];
    const r = i + 3;
    if (i < 3) {
      s2.push([
        name,
        cell(`COUNTIF('جدول المذاكرة'!$B$3:$B$${lastRow}, A${r})`, total),
        cell(`COUNTIFS('جدول المذاكرة'!$B$3:$B$${lastRow}, A${r}, 'جدول المذاكرة'!$E$3:$E$${lastRow}, "مكتمل")`, done),
        cell(`B${r}-C${r}`, remaining),
        cell(`IF(B${r}=0, 0, C${r}/B${r})`, total ? done / total : 0, "0%"),
      ]);
    } else {
      s2.push([
        name,
        cell("SUM(B3:B5)", total),
        cell("SUM(C3:C5)", done),
        cell("SUM(D3:D5)", remaining),
        cell("IF(B6=0, 0, C6/B6)", total ? done / total : 0, "0%"),
      ]);
    }
  });

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(s1);
  const ws2 = XLSX.utils.aoa_to_sheet(s2);
  ws1["!cols"] = [
    { wch: 5 },
    { wch: 20 },
    { wch: 15 },
    { wch: 34 },
    { wch: 14 },
    { wch: 14 },
    { wch: 28 },
  ];
  ws2["!cols"] = [{ wch: 22 }, { wch: 17 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws1, "جدول المذاكرة");
  XLSX.utils.book_append_sheet(wb, ws2, "ملخص التقدم");
  XLSX.writeFile(wb, "study_plan_schedule.xlsx");
  toast("تم تصدير الملف بنجاح 📄");
}

/* ---------- boot ---------- */

async function loadWasm() {
  if (window.__WASM__) return window.__WASM__; // test hook: pre-instantiated module
  const resp = await fetch("pkg/app.wasm");
  if (!resp.ok) throw new Error("failed to fetch pkg/app.wasm: " + resp.status);
  const { instance } = await WebAssembly.instantiate(await resp.arrayBuffer(), {});
  return instance.exports;
}

async function boot() {
  try {
    wasm = await loadWasm();
    loadState();
    renderAll();
    bindEvents();
    setView(currentView(), false);
  } catch (err) {
    console.error(err);
    const panel = $("#planPanel");
    if (panel) panel.dataset.view = "table"; // show the error state in the table
    $("#rows").innerHTML =
      '<div class="empty-state"><span class="big">⚠️</span>تعذّر تحميل محرك Rust — أعد تحميل الصفحة</div>';
    try {
      toast("⚠️ تعذّر تحميل محرك Rust");
    } catch (e) {
      /* toast element missing */
    }
  }
}

window.__bootPromise = boot();
