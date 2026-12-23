const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const PER_PAGE = 3;         // Spiele pro Seite (weniger = größere Schrift)
const PAGE_SECONDS = 8;     // Sekunden pro Seite, danach wechselt die Anzeige
const BY_GROUP = true;      // true: jede Gruppe bekommt eigene Seiten, false: alle gemischt

let S = {}, sig = "", key = "", list = [], pages = [], page = 0, rot;

// Schrift pro Karte verkleinern, bis Namen (und Mitglieder) sicher hineinpassen
function fit() {
  const over = g => {
    const r = g.getBoundingClientRect();
    return [...g.children].some(c => { const q = c.getBoundingClientRect(); return q.top < r.top + 2 || q.bottom > r.bottom - 2 || q.left < r.left || q.right > r.right; });
  };
  document.querySelectorAll(".game").forEach(g => {
    g.style.removeProperty("--fs");
    let fs = parseFloat(getComputedStyle(g.querySelector(".tn")).fontSize);
    while (over(g) && fs > 11) { fs *= 0.93; g.style.setProperty("--fs", fs + "px"); }
  });
}
window.addEventListener("resize", fit);

const players = n => ((S.teams || []).find(t => t.name === n)?.players || []).join(" / ");
const team = n => `<div class="team"><div class="tn">${esc(n || "–")}</div>${players(n) ? `<div class="pl">${esc(players(n))}</div>` : ""}</div>`;
const where = g => `<div class="where"><small>${esc(S.settings?.venue || "Feld")}</small><b>${esc(g.field ?? "–")}</b>${g.group && !BY_GROUP ? `<em>${esc(g.group)}</em>` : ""}</div>`;
const row = g => `<article class="game wf">${where(g)}${team(g.team1)}<div class="vs">VS</div>${team(g.team2)}</article>`;

function paginate() {                              // Seiten bilden: pro Gruppe getrennt, je PER_PAGE Spiele
  const grp = g => BY_GROUP ? (g.koName || g.group || "") : "";
  const order = [...new Set([...(S.groups || []).map(g => g.name), ...list.map(grp)])];
  return order.flatMap(n => {
    const gs = list.filter(g => grp(g) === n), out = [];
    for (let i = 0; i < gs.length; i += PER_PAGE) out.push({ group: n, games: gs.slice(i, i + PER_PAGE) });
    return out;
  });
}

function show() {                                   // aktuelle Seite zeichnen
  page %= Math.max(1, pages.length);
  const cur = pages[page], el = $("#list");
  el.style.setProperty("--n", Math.max(1, Math.min(PER_PAGE, ...pages.map(p => p.games.length), PER_PAGE)));
  el.innerHTML = cur ? cur.games.map(row).join("") : '<p class="empty">Aktuell muss sich niemand bereitmachen.</p>';
  el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap");
  $("#grp").textContent = cur?.group || "";
  $("#pager").innerHTML = pages.length > 1 ? `<span>${page + 1} / ${pages.length}</span>` + pages.map((_, i) => `<i${i === page ? ' class="on"' : ""}></i>`).join("") : "";
  const bar = $("#bar"); bar.classList.remove("run"); void bar.offsetWidth;
  if (pages.length > 1) { bar.style.setProperty("--d", PAGE_SECONDS + "s"); bar.classList.add("run"); }
  fit();
}

function cycle() {
  clearTimeout(rot);
  if (pages.length > 1) rot = setTimeout(() => { page++; show(); cycle(); }, PAGE_SECONDS * 1000);
}

function render() {
  $("#title").textContent = S.title || "Turnier";
  $("#subtitle").textContent = S.subtitle || "";
  $("#round").textContent = "Runde " + (S.round ?? "–");
  list = (S.games || []).filter(g => g.status === "prepared").sort((a, b) => a.round - b.round || a.id - b.id);
  const k = JSON.stringify([list.map(g => [g.id, g.field, g.group, g.team1, g.team2]), (S.groups || []).map(g => g.name), S.settings?.venue, (S.teams || []).map(t => t.players)]);
  if (k !== key) { key = k; pages = paginate(); show(); cycle(); }       // Seitenwechsel läuft nur neu an, wenn sich die Liste ändert
}

async function poll() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw 0;
    S = await r.json();
    $("#offline").hidden = true;
    const s = JSON.stringify(S);
    if (s !== sig) { sig = s; render(); }
  } catch { $("#offline").hidden = false; }
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("tm-theme", t); } catch {}
  document.querySelectorAll("[data-t]").forEach(b => b.classList.toggle("on", b.dataset.t === t));
}

document.addEventListener("click", e => { const b = e.target.closest("[data-t]"); if (b) setTheme(b.dataset.t); });

// Tastatur (praktisch am Beamer): T = Farbschema wechseln, F = Vollbild
const THEMES = ["light", "dark", "projector", "projector-light"];
document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "t" || e.key === "T") setTheme(THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % THEMES.length]);
  if (e.key === "f" || e.key === "F") document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
});

let theme = "dark";
try { theme = localStorage.getItem("tm-theme") || theme; } catch {}
setTheme(theme);
poll();
setInterval(poll, 1000);
