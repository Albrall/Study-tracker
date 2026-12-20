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
const $ = (sel) => document.querySelector(sel);

let wasm = null;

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

function bindEvents() {
  $("#rows").addEventListener("change", (e) => {
    const sel = e.target.closest(".status-select");
    if (!sel) return;
    const row = sel.closest(".row");
    const id = Number(row.dataset.id);
    const topic = row.dataset.topic || "";
    const code = Number(sel.value);
    wasm.set_status(id, code);
    renderAll();
    saveState();
    if (code === 2) toast("✅ " + topic + " — مكتمل");
    else if (code === 1) toast("⏳ " + topic + " — جاري");
  });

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
  } catch (err) {
    console.error(err);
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
