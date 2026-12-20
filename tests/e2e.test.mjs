import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { JSDOM } from "jsdom";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const appJs = readFileSync(join(root, "app.js"), "utf8");
const wasmBytes = readFileSync(join(root, "pkg", "app.wasm"));

const STORAGE_KEY = "study-tracker-v3";
const store = {}; // shared localStorage across simulated reloads

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass++;
    console.log("  ✓ " + name);
  } else {
    fail++;
    console.log("  ✗ FAIL: " + name);
  }
}

async function makeWindow() {
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  w.__WASM__ = instance.exports;
  Object.defineProperty(w, "localStorage", {
    value: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    configurable: true,
  });
  w.confirm = () => true;
  w.eval(appJs);
  await w.__bootPromise;
  return w;
}

/* ------------------------------------------------------------------ */
console.log("— boot & initial render —");
const w1 = await makeWindow();
const d1 = w1.document;

check("23 rows rendered", d1.querySelectorAll(".row").length === 23);
check("5 summary rows", d1.querySelectorAll(".sum-row").length === 5);
check("statTotal = 23", d1.querySelector("#statTotal").textContent === "23");
check("statTodo = 23", d1.querySelector("#statTodo").textContent === "23");
check("ring = 0%", d1.querySelector("#ringPct").textContent === "0%");
check(
  "every row has a status select",
  [...d1.querySelectorAll(".row")].every((r) => r.querySelector(".status-select"))
);
check(
  "every row has a notes input",
  [...d1.querySelectorAll(".row")].every((r) => r.querySelector(".notes-input"))
);
check(
  "row order follows the spreadsheet",
  d1.querySelectorAll(".row")[0].dataset.topic === "ECG: Basic Consideration" &&
    d1.querySelectorAll(".row")[22].dataset.topic === "Hemolytic Disorders"
);
check(
  "statuses default to لم يبدأ",
  [...d1.querySelectorAll(".status-select")].every((s) => s.value === "0")
);

/* ------------------------------------------------------------------ */
console.log("— calendar view (default) —");
check("default view is calendar", d1.querySelector("#planPanel").dataset.view === "calendar");
check("calendar has 5 day columns", d1.querySelectorAll(".cal-day").length === 5);
check("calendar shows all 23 cards", d1.querySelectorAll(".cal-card").length === 23);
check("day 1 has 4 cards", d1.querySelectorAll('.cal-day[data-day="1"] .cal-card').length === 4);
check("day 2 has 6 cards", d1.querySelectorAll('.cal-day[data-day="2"] .cal-card').length === 6);
check("day 4 has 5 cards", d1.querySelectorAll('.cal-day[data-day="4"] .cal-card').length === 5);
check(
  "every calendar card has a status select",
  [...d1.querySelectorAll(".cal-card")].every((c) => c.querySelector(".status-select"))
);

/* ------------------------------------------------------------------ */
console.log("— status change propagates to stats & summary —");
const sel0 = d1.querySelectorAll(".row")[0].querySelector(".status-select");
sel0.value = "2";
sel0.dispatchEvent(new w1.Event("change", { bubbles: true }));
check("statDone = 1", d1.querySelector("#statDone").textContent === "1");
check("ring = 4%", d1.querySelector("#ringPct").textContent === "4%");
check("row has is-done class", d1.querySelectorAll(".row")[0].classList.contains("is-done"));
check("select shows st-done", d1.querySelectorAll(".row")[0].querySelector(".status-select").classList.contains("st-done"));
const sum0 = d1.querySelectorAll(".sum-row")[1]; // [0] is the head row
check(
  "cardio summary 11 / 1 / 10",
  [...sum0.querySelectorAll(".cell-c")].map((c) => c.textContent).join(",") === "11,1,10"
);
check(
  "state persisted to localStorage",
  typeof store[STORAGE_KEY] === "string" && store[STORAGE_KEY].startsWith("v3\n")
);
check(
  "calendar card 1 reflects the new status",
  d1.querySelector('.cal-card[data-id="1"] .status-select').classList.contains("st-done")
);

/* ------------------------------------------------------------------ */
console.log("— reload restores saved state in a fresh wasm instance —");
const w2 = await makeWindow();
check("reloaded statDone = 1", w2.document.querySelector("#statDone").textContent === "1");
check(
  "reloaded row is-done",
  w2.document.querySelectorAll(".row")[0].classList.contains("is-done")
);

/* ------------------------------------------------------------------ */
console.log("— filters —");
const dayF = d1.querySelector("#dayFilter");
dayF.value = "5";
dayF.dispatchEvent(new w1.Event("change", { bubbles: true }));
check("day 5 → 4 rows", d1.querySelectorAll(".row").length === 4);
check("calendar follows day filter → 4 cards", d1.querySelectorAll(".cal-card").length === 4);
dayF.value = "-1";
dayF.dispatchEvent(new w1.Event("change", { bubbles: true }));
check("back to all days → 23 rows", d1.querySelectorAll(".row").length === 23);

const search = d1.querySelector("#searchInput");
search.value = "anemia";
search.dispatchEvent(new w1.Event("input", { bubbles: true }));
check("search 'anemia' → 3 rows", d1.querySelectorAll(".row").length === 3);
check("calendar follows search → 3 cards", d1.querySelectorAll(".cal-card").length === 3);
search.value = "";
search.dispatchEvent(new w1.Event("input", { bubbles: true }));
check("cleared search → 23 rows", d1.querySelectorAll(".row").length === 23);

d1.querySelector('.chip[data-sys="1"]').click();
check("Pulmonary chip → 8 rows", d1.querySelectorAll(".row").length === 8);
d1.querySelector('.chip[data-sys="-1"]').click();
check("All chip → 23 rows", d1.querySelectorAll(".row").length === 23);

const statusF = d1.querySelector("#statusFilter");
statusF.value = "2";
statusF.dispatchEvent(new w1.Event("change", { bubbles: true }));
check("status filter مكتمل → 1 row", d1.querySelectorAll(".row").length === 1);
statusF.value = "-1";
statusF.dispatchEvent(new w1.Event("change", { bubbles: true }));
check("cleared status filter → 23 rows", d1.querySelectorAll(".row").length === 23);

d1.querySelector('.view-btn[data-view="table"]').click();
check(
  "view toggle switches to table",
  d1.querySelector("#planPanel").dataset.view === "table" &&
    d1.querySelector('.view-btn[data-view="table"]').classList.contains("active")
);
d1.querySelector('.view-btn[data-view="calendar"]').click();
check(
  "view toggle switches back to calendar",
  d1.querySelector("#planPanel").dataset.view === "calendar" &&
    d1.querySelector('.view-btn[data-view="calendar"]').classList.contains("active")
);

/* ------------------------------------------------------------------ */
console.log("— notes —");
const notes1 = d1.querySelectorAll(".row")[1].querySelector(".notes-input");
notes1.value = "مراجعة سريعة";
notes1.dispatchEvent(new w1.Event("input", { bubbles: true }));
check(
  "note persisted via Rust serializer",
  store[STORAGE_KEY].includes("مراجعة سريعة")
);

/* ------------------------------------------------------------------ */
console.log("— reset —");
d1.querySelector("#resetBtn").click();
check("reset → statDone = 0", d1.querySelector("#statDone").textContent === "0");
check("reset → notes cleared", !store[STORAGE_KEY].includes("مراجعة سريعة"));

/* ------------------------------------------------------------------ */
console.log("— Excel export (SheetJS mock fed by Rust data) —");
// the previous reset cleared everything; set one status so the export carries a live label
const selE = d1.querySelectorAll(".row")[0].querySelector(".status-select");
selE.value = "2";
selE.dispatchEvent(new w1.Event("change", { bubbles: true }));
let exported = null;
w1.XLSX = {
  utils: {
    book_new: () => ({ SheetNames: [], Sheets: {} }),
    aoa_to_sheet: (aoa) => ({ aoa }),
    book_append_sheet: (wb, ws, name) => {
      wb.SheetNames.push(name);
      wb.Sheets[name] = ws;
    },
  },
  writeFile: (wb, name) => {
    exported = { wb, name };
  },
};
d1.querySelector("#exportBtn").click();
check("export triggered with xlsx name", exported && exported.name === "study_plan_schedule.xlsx");
check("export has both sheets", exported && exported.wb.SheetNames.length === 2);
check(
  "export sheet names are Arabic",
  exported &&
    exported.wb.SheetNames[0] === "جدول المذاكرة" &&
    exported.wb.SheetNames[1] === "ملخص التقدم"
);
check(
  "sheet 1 = title + header + 23 rows",
  exported && exported.wb.Sheets["جدول المذاكرة"].aoa.length === 25
);
check(
  "sheet 1 carries live status label",
  exported && exported.wb.Sheets["جدول المذاكرة"].aoa[2][4] === "مكتمل"
);
check(
  "summary has title + header + 3 systems + total",
  exported && exported.wb.Sheets["ملخص التقدم"].aoa.length === 6
);

/* ------------------------------------------------------------------ */
console.log("— theme —");
const themeBefore = d1.documentElement.dataset.theme || "light";
d1.querySelector("#themeBtn").click();
check("theme toggled", d1.documentElement.dataset.theme !== themeBefore);

/* ------------------------------------------------------------------ */
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
