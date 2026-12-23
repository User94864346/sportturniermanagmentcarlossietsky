const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = s => { s = Math.max(0, Math.floor(s)); return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); };
const secs = f => { const t = f.timer; return t.running && t.startedAt ? Math.max(0, t.seconds - Math.floor((Date.now() - t.startedAt) / 1000)) : t.seconds; };
// Einstellungen (im Admin unter "Einstellungen" änderbar): Begriffe, Spielzeit, Punktewertung
const DEFAULTS = { venue: "Feld", venues: "Felder", participant: "Team", participants: "Teams", minutes: 10, win: 3, draw: 1, loss: 0 };
const PRESETS = { teams: DEFAULTS, players: { venue: "Tisch", venues: "Tische", participant: "Spieler", participants: "Spieler", minutes: 0, win: 1, draw: 0.5, loss: 0 } };
const L = {};
const labels = () => { const t = S.settings; Object.assign(L, { v: t.venue, vs: t.venues, p: t.participant, ps: t.participants }); };
const tpl = t => t.replace(/\{(vs|v|ps|p)\}/g, (_, k) => L[k]);
const applyLabels = () => {
  document.querySelectorAll("[data-l]").forEach(el => el.textContent = tpl(el.dataset.l));
  document.querySelectorAll("[data-lph]").forEach(el => el.placeholder = tpl(el.dataset.lph));
};
const mins = () => (+S.settings.minutes || 0) * 60;
const hint = () => $("#tableHint").textContent = `Sieg = ${S.settings.win} Punkte, Unentschieden = ${S.settings.draw}, Niederlage = ${S.settings.loss}. Es zählen nur beendete Spiele.`;
function fillSettings() { document.querySelectorAll("[data-s]").forEach(el => el.value = S.settings[el.dataset.s]); hint(); }
const LABEL = { playing: "Läuft", prepared: "Bereit", scheduled: "Geplant", finished: "Beendet" };
const ORDER = { playing: 0, prepared: 1, scheduled: 2, finished: 3 };
let S, saveT;

const newTimer = s => ({ running: false, seconds: s, startedAt: null });
const fld = d => S.fields[+d.i];
const gm = d => S.games.find(g => g.id === +d.id);
const gameOf = f => S.games.find(g => g.status === "playing" && g.field === f.number);
const clear = f => Object.assign(f, { team1: "", team2: "", score1: 0, score2: 0, status: "pause", timer: newTimer(0) });
let toastT;
function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.append(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4500);
}
window.addEventListener("error", e => toast("Fehler: " + e.message));
const grpOf = n => S.teams.find(t => t.name === n)?.group || "";
const allowedOn = (g, f) => { const a = S.groups.find(x => x.name === g.group)?.fields || []; return !a.length || a.includes(f.number); };
function freeFieldFor(g) {                      // erstes freies, nicht reserviertes Feld der Gruppe
  const taken = new Set(S.games.filter(x => x !== g && x.status === "prepared" && x.field != null).map(x => x.field));
  return S.fields.find(f => !f.team1 && !taken.has(f.number) && allowedOn(g, f));
}
const pick = i => {
  const o = S.games.filter(g => (g.status === "prepared" || g.status === "scheduled") && allowedOn(g, S.fields[i]))
    .sort((a, b) => (a.status === "prepared" ? 0 : 1) - (b.status === "prepared" ? 0 : 1) || a.round - b.round || a.id - b.id);
  if (!o.length) return '<p class="mut" style="margin:.8rem 0">Frei. Kein Spiel verfügbar.</p>';
  return `<div class="pick"><select data-pick="${i}">${o.map(g => `<option value="${g.id}">${g.status === "prepared" ? "★ " : ""}R${g.round}: ${esc(g.team1)} – ${esc(g.team2)}</option>`).join("")}</select><button class="sm" data-a="start" data-i="${i}">Spiel starten</button></div>`;
};
const nextId = a => Math.max(0, ...a.map(x => +x.id || 0)) + 1;

function normalize() {
  S.settings = { ...DEFAULTS, ...S.settings }; labels();
  S.title ??= "Turnier"; S.subtitle ??= ""; S.round ??= 1;
  for (const k of ["teams", "games", "fields"]) if (!Array.isArray(S[k])) S[k] = [];
  S.fields.forEach(f => {
    f.status = f.status === "playing" ? "playing" : "pause";
    f.team1 ??= ""; f.team2 ??= ""; f.score1 ??= 0; f.score2 ??= 0;
    f.timer = { ...newTimer(0), ...f.timer };
  });
  S.groups = Array.isArray(S.groups) ? S.groups : [];
  S.groups.forEach(g => g.fields = Array.isArray(g.fields) ? g.fields.map(Number) : []);
  S.phase = +S.phase || 1; S.phases = Array.isArray(S.phases) ? S.phases : [];
  S.teams.forEach(t => { t.group ??= ""; t.out = !!t.out; }); S.games.forEach(g => { g.group ??= ""; g.phase ??= S.phase; });
  const seen = new Set();
  S.fields.forEach(f => { while (!f.number || seen.has(+f.number)) f.number = (+f.number || 0) + 1; seen.add(+f.number); });
  delete S.next_games; delete S.prepared_game;      // wird im Display aus dem Spielplan berechnet
}

const conn = ok => { const c = $("#conn"); c.textContent = ok ? "Verbunden" : "Offline"; c.className = "pill" + (ok ? " ok" : ""); };

async function load() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw 0;
    S = await r.json(); normalize(); conn(true);
    let fixed = false;
    S.games.filter(g => g.status === "prepared" && g.field == null).forEach(g => { const f = freeFieldFor(g); if (f) { g.field = f.number; fixed = true; } });
    if (fixed) save();
    $("#title").value = S.title; $("#subtitle").value = S.subtitle; $("#round").value = S.round;
    $("#autoRound").checked = S.autoRound !== false; $("#round").disabled = S.autoRound !== false;
    $("#perRound").value = S.perRound || S.fields.length || 1;
    $("#thirdPlace").checked = S.thirdPlace !== false;
    $("#topN").value = S.topN || 0; $("#topOnly").checked = !!S.topOnly;
    let tab = "fields"; try { tab = localStorage.getItem("tm-tab") || tab; } catch {}
    showTab(tab);
    fillSettings(); applyLabels();
    render();
  } catch { conn(false); }
}

function save() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    try {
      const r = await fetch("/api/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(S) });
      if (!r.ok) throw 0;
      conn(true);
    } catch { conn(false); }
  }, 150);
}
function syncRound() {                      // aktuelle Runde = kleinste Runde mit offenen Spielen
  if (S.autoRound === false || !S.games.length) return;
  const open = S.games.filter(g => g.status !== "finished");
  S.round = open.length ? Math.min(...open.map(g => +g.round || 1)) : Math.max(...S.games.map(g => +g.round || 1));
  $("#round").value = S.round;
}
const commit = () => { S.games.forEach(g => g.phase ??= S.phase); koCheck(); syncRound(); render(); save(); };

const cap = g => S.groups.find(x => x.name === g.group)?.fields.length || Infinity;
function autoRounds(list, per, start = 1, done = []) {   // kein Team doppelt pro Runde, max. "per" Spiele
  const cnt = {}, add = g => [g.team1, g.team2].forEach(t => cnt[t] = (cnt[t] || 0) + 1);
  done.forEach(add);
  let rest = [...list], r = start;
  while (rest.length) {
    rest.sort((a, b) => (cnt[a.team1] || 0) + (cnt[a.team2] || 0) - (cnt[b.team1] || 0) - (cnt[b.team2] || 0));
    const used = new Set(), left = [], gn = {}; let n = 0;
    for (const g of rest) {
      if (n < per && !used.has(g.team1) && !used.has(g.team2) && (gn[g.group || ""] || 0) < cap(g)) { gn[g.group || ""] = (gn[g.group || ""] || 0) + 1; g.round = r; used.add(g.team1).add(g.team2); add(g); n++; }
      else left.push(g);
    }
    rest = left; r++;
  }
}
const perRound = () => Math.max(1, +$("#perRound").value || S.fields.length || 1);

let viewPhase = 0;                              // 0 = aktuelle Phase, sonst abgeschlossene Phase anzeigen
function standings(names, fin = false) {         // nur Spiele der aktuellen Phase
  const rows = Object.fromEntries(names.map(n => [n, { name: n, p: 0, w: 0, d: 0, l: 0, f: 0, a: 0 }]));
  S.games.filter(g => g.status === "finished" && g.phase === S.phase && fin === (g.group === "Finale") && !g.ko && rows[g.team1] && rows[g.team2]).forEach(g => {
    const x = rows[g.team1], y = rows[g.team2], s1 = +g.score1 || 0, s2 = +g.score2 || 0;
    x.p++; y.p++; x.f += s1; x.a += s2; y.f += s2; y.a += s1;
    if (s1 > s2) { x.w++; y.l++; } else if (s1 < s2) { y.w++; x.l++; } else { x.d++; y.d++; }
  });
  return Object.values(rows).map(r => ({ ...r, pts: r.w * S.settings.win + r.d * S.settings.draw + r.l * S.settings.loss, diff: r.f - r.a }))
    .sort((a, b) => b.pts - a.pts || b.diff - a.diff || b.f - a.f || a.name.localeCompare(b.name));
}
function pools() {                               // Tabellen der aktuellen Phase: [Name, Mitglieder, Finale?]
  const c = [...S.groups.map(g => g.name), ""].map(n => [n, S.teams.filter(t => (t.group || "") === n && !t.out).map(t => t.name), false]);
  c.push(["Finale", S.teams.filter(t => !t.out).map(t => t.name), true]);
  const cur = S.games.filter(g => g.phase === S.phase && !g.ko);
  return c.filter(([, m, fin]) => m.length && (cur.length ? cur.some(g => (g.group === "Finale") === fin && m.includes(g.team1) && m.includes(g.team2)) : !fin));
}
function koHtml() {
  const g = S.games.filter(x => x.ko && x.phase === S.phase), rounds = [...new Set(g.map(x => x.ko))].sort((a, b) => a - b);
  if (!g.length) return "";
  return `<h3>K.-o.-Runde</h3><div class="card">${rounds.map(r => { const gs = g.filter(x => x.ko === r); return `<div><b>${esc(gs[0].koName)}:</b> ${gs.map(x => `${esc(x.team1)} ${x.score1 ?? "–"}:${x.score2 ?? "–"} ${esc(x.team2)}`).join(" · ")}</div>`; }).join("")}`
    + (S.ko?.active && S.ko.byes?.length ? `<div class="mut">Freilos: ${esc(S.ko.byes.join(", "))}</div>` : "") + (S.ko?.champion ? `<div><b>🏆 Sieger: ${esc(S.ko.champion)}</b>${S.ko.second ? ` · 2. ${esc(S.ko.second)}` : ""}${S.ko.third ? ` · 3. ${esc(S.ko.third)}` : ""}</div>` : "") + "</div>";
}
function renderTable() {
  const sel = $("#phaseView");
  if (!S.phases.some(p => p.phase === viewPhase)) viewPhase = 0;
  sel.innerHTML = `<option value="0">Aktuelle Phase: ${esc(phaseName(S.phase))}</option>` + S.phases.map(p => `<option value="${p.phase}">${esc(p.name)} (abgeschlossen)</option>`).join("");
  sel.value = viewPhase;
  const pn = $("#phaseName"); if (document.activeElement !== pn) pn.value = phaseName(S.phase);
  const cell = r => `<td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.f}:${r.a}</td><td>${r.diff > 0 ? "+" : ""}${r.diff}</td><td><b>${r.pts}</b></td>`;
  const th = extra => `<thead><tr><th>#</th><th>${esc(L.p)}</th><th>Sp.</th><th>S</th><th>U</th><th>N</th><th>Punkte</th><th>Diff.</th><th>Pkt.</th>${extra}</tr></thead>`;
  if (viewPhase) {                               // Momentaufnahme einer abgeschlossenen Phase
    const by = {};
    S.phases.find(p => p.phase === viewPhase).rows.forEach(r => (by[r.group] ??= []).push(r));
    $("#standings").innerHTML = Object.entries(by).map(([n, rows]) => `<h3>${esc(n || "Ohne Gruppe")}</h3><div class="card table"><table>${th("<th>Ergebnis</th>")}<tbody>${rows.map(r =>
      `<tr class="${r.result === "weiter" ? "adv" : "out"}"><td>${r.rank}</td><td>${esc(r.name)}</td>${cell(r)}<td>${esc(r.result)}</td></tr>`).join("")}</tbody></table></div>`).join("");
    return;
  }
  const N = Math.max(0, +S.topN || 0), ranked = pools().map(([n, m, fin]) => [n, standings(m, fin)]), many = ranked.length > 1 || S.groups.length > 0;
  const summary = N ? `<div class="card" style="margin-bottom:1rem"><b>Weiter (beste ${N}${many ? " pro Tabelle" : ""}):</b>${ranked.map(([n, rows]) =>
    `<div>${many ? `<span class="mut">${esc(n || "Ohne Gruppe")}:</span> ` : ""}${rows.slice(0, N).map(r => esc(r.name)).join(", ") || "–"}</div>`).join("")}</div>` : "";
  $("#standings").innerHTML = summary + (ranked.map(([n, rows]) => `${many ? `<h3>${esc(n || "Ohne Gruppe")}</h3>` : ""}<div class="card table"><table>${th("")}<tbody>${rows.map((r, i) => {
    const adv = N && i < N;
    return N && S.topOnly && !adv ? "" : `<tr class="${adv ? "adv" : ""}"><td>${i + 1}${adv ? " ✓" : ""}</td><td>${esc(r.name)}</td>${cell(r)}</tr>`;
  }).join("")}</tbody></table></div>`).join("") || `<p class="mut">Noch keine ${L.ps}.</p>`) + koHtml();
}

// --- CSV-Export (Excel-tauglich: Semikolon, UTF-8 mit BOM, Dezimalkomma)
const csv = rows => "\uFEFF" + rows.map(r => r.map(c => {
  const v = typeof c === "number" ? String(c).replace(".", ",") : String(c ?? "");
  return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}).join(";")).join("\r\n");
function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
const today = () => new Date().toISOString().slice(0, 10);
function exportPhases() {                        // Ergebnisse aller Phasen, alle Teams
  const rows = [["Phase", "Name", "Abgeschlossen", "Gruppe", "Platz", L.p, "Spiele", "Siege", "Unentschieden", "Niederlagen", "Punkte erzielt", "Punkte kassiert", "Differenz", "Tabellenpunkte", "Ergebnis"]];
  S.phases.forEach(p => p.rows.forEach(r => rows.push([p.phase, p.name, new Date(p.closed).toLocaleString("de-DE"), r.group, r.rank, r.name, r.p, r.w, r.d, r.l, r.f, r.a, r.diff, r.pts, r.result])));
  if (S.games.some(g => g.phase === S.phase)) pools().forEach(([n, m, fin]) => standings(m, fin).forEach((r, i) => rows.push([S.phase, phaseName(S.phase), "", n, i + 1, r.name, r.p, r.w, r.d, r.l, r.f, r.a, r.diff, r.pts, "läuft"])));
  download(`phasen_${today()}.csv`, csv(rows));
}
function exportGames() {                         // jedes Spiel mit Phase, Runde, Gruppe, Spielort, Ergebnis, Sieger
  const rows = [["Phase", "Runde", "Gruppe", "K.-o.-Runde", L.v, "Nr.", `${L.p} 1`, `${L.p} 2`, "Punkte 1", "Punkte 2", "Sieger", "Status"]];
  [...S.games].sort((a, b) => a.phase - b.phase || a.round - b.round || a.id - b.id).forEach(g => {
    const done = g.status === "finished", win = !done ? "" : g.score1 > g.score2 ? g.team1 : g.score1 < g.score2 ? g.team2 : "Unentschieden";
    rows.push([g.phase, g.round, g.group || "", g.koName || "", g.playedOn ?? g.field ?? "", g.id, g.team1, g.team2, g.score1 ?? "", g.score2 ?? "", win, LABEL[g.status] || g.status]);
  });
  download(`spiele_${today()}.csv`, csv(rows));
}

function renderGroups() {
  $("#groups").innerHTML = S.groups.map((g, i) => `<article class="card"><div class="head"><input data-gname="${i}" value="${esc(g.name)}"><button class="sm ghost" data-a="delGroup" data-i="${i}">✕</button></div>
    <div class="row" style="margin-bottom:.7rem">${S.fields.map(f => `<label><input type="checkbox" data-gf="${i}" value="${f.number}"${g.fields.includes(f.number) ? " checked" : ""}> ${esc(L.v)} ${esc(f.number)}</label>`).join("") || `<span class="mut">Noch keine ${esc(L.vs)}.</span>`}${g.fields.length ? "" : `<small class="mut">Keine Auswahl = alle ${esc(L.vs)}</small>`}</div>
    <div class="chips" style="margin:0">${S.teams.filter(t => t.group === g.name).map(t => `<span class="chip">${esc(t.name)}</span>`).join("") || `<span class="mut">Keine ${esc(L.ps)} zugeordnet.</span>`}</div></article>`).join("")
    || '<p class="mut">Noch keine Gruppen. Lege Gruppen an oder verteile automatisch.</p>';
}
function showTab(n) {
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("on", b.dataset.tab === n));
  document.querySelectorAll("[data-pane]").forEach(p => p.hidden = p.dataset.pane !== n);
  try { localStorage.setItem("tm-tab", n); } catch {}
}

function render() {
  const n = plan().length, k = S.fields.filter(f => f.team1 && !f.timer.running && f.timer.seconds > 0).length;
  $("#startAll").textContent = n ? `▶ Alle starten (${n} platzieren)` : k ? `▶ Alle starten (${k} Uhren)` : "▶ Alle starten";
  renderTable(); renderGroups();
  $("#fields").innerHTML = S.fields.map((f, i) => {
    const live = f.status === "playing" && f.team1, t = f.timer, res = S.games.find(g => g.status === "prepared" && g.field === f.number);
    const pts = k => live ? `<div class="btns"><button class="sm" data-a="score" data-i="${i}" data-k="${k}" data-d="1">+1</button><button class="sm ghost" data-a="score" data-i="${i}" data-k="${k}" data-d="-1">−1</button></div>` : "";
    return `<article class="card field${live ? " live" : ""}">
      <div class="head"><h2>${L.v} ${esc(f.number)}</h2>${live ? '<span class="s-playing">● Spielt</span>' : `<button class="sm ghost" data-a="delField" data-i="${i}" title="${L.v} löschen">✕</button>`}</div>
      ${live ? `<div class="vs"><b>${esc(f.team1)}</b><span class="mid">VS</span><b>${esc(f.team2)}</b>
        <div><div class="n">${f.score1}</div>${pts(1)}</div><span></span><div><div class="n">${f.score2}</div>${pts(2)}</div></div>`
        : res ? `<div class="pick"><b style="flex:1;align-self:center">Vorbereitet: ${esc(res.team1)} – ${esc(res.team2)}</b><button class="sm" data-a="assign" data-id="${res.id}">Starten</button></div>` : pick(i)}
      ${S.settings.minutes > 0 ? `      <div class="timer" data-n="${i}">${fmt(secs(f))}</div>
      <div class="btns">
        <button class="sm" data-a="toggle" data-i="${i}">${t.running ? "⏸ Stopp" : "▶ Start"}</button>
        <button class="sm ghost" data-a="time" data-i="${i}" data-d="-60">−1 min</button>
        <button class="sm ghost" data-a="time" data-i="${i}" data-d="60">+1 min</button>
        <button class="sm ghost" data-a="time" data-i="${i}" data-d="300">+5 min</button>
        <button class="sm ghost" data-a="resetTimer" data-i="${i}" title="Zeit zurücksetzen">↺</button>
      </div>` : ""}
      ${live ? `<div class="btns"><button class="sm" data-a="finish" data-i="${i}">Spiel beenden</button><button class="sm ghost" data-a="cancelPlay" data-i="${i}">Zurück in den Plan</button></div>` : ""}
    </article>`;
  }).join("") || `<p class="mut">Noch keine ${L.vs} angelegt.</p>`;

  const rank = g => ORDER[g.status] ?? 9;
  $("#games").innerHTML = [...S.games].sort((a, b) => rank(a) - rank(b) || a.round - b.round || a.id - b.id).map(g => {
    const b = (a, txt, c = "ghost") => `<button class="sm ${c}" data-a="${a}" data-id="${g.id}">${txt}</button>`;
    const acts = { prepared: b("assign", "Starten", "") + b("unprep", "↩") + b("delGame", "✕"),
      scheduled: b("prep", "Vorbereiten") + b("assign", "Starten", "") + b("delGame", "✕"),
      finished: b("edit", "✎ Ergebnis") + b("reopen", "↩") + b("delGame", "✕") }[g.status] || "";
    return `<tr><td>${g.id}</td><td>${g.round}</td><td>${esc(g.koName || g.group || "–")}</td><td>${esc(g.team1)}</td><td>${g.score1 ?? "–"} : ${g.score2 ?? "–"}</td><td>${esc(g.team2)}</td>
      <td><span class="tag s-${g.status}">${LABEL[g.status] || g.status}${g.field != null && (g.status === "playing" || g.status === "prepared") ? " · " + L.v + " " + g.field : ""}</span></td><td>${acts}</td></tr>`;
  }).join("") || `<tr><td colspan="8" class="mut">Noch keine Spiele. Lege ${L.ps} an und generiere den Spielplan.</td></tr>`;

  $("#teams").innerHTML = S.teams.map(t => `<span class="chip${t.out || t.koOut ? " out" : ""}">${esc(t.name)}${t.out ? "<small>ausgeschieden</small>" : t.koOut ? "<small>K.-o. raus</small>" : ""}${t.players?.length ? `<small>${esc(t.players.join(" / "))}</small>` : ""}${S.groups.length ? `<select data-grp="${t.id}">${["", ...S.groups.map(g => g.name)].map(n => `<option value="${esc(n)}"${(t.group || "") === n ? " selected" : ""}>${n ? esc(n) : "Ohne Gruppe"}</option>`).join("")}</select>` : ""}<button class="sm ghost" data-a="delTeam" data-id="${t.id}">✕</button></span>`).join("");
}

function put(g, f) {
  const names = [g.team1, g.team2], mine = x => [x.team1, x.team2].some(n => names.includes(n));
  if (f.team1) return toast(`${L.v} ${f.number} ist belegt.`);
  const res = S.games.find(x => x !== g && x.status === "prepared" && x.field === f.number);
  if (res) return toast(`${L.v} ${f.number} ist reserviert (${res.team1} / ${res.team2}).`);
  if (!allowedOn(g, f)) return toast(`${L.v} ${f.number} gehört nicht zu ${g.group}.`);
  const busy = S.fields.find(x => x.team1 && mine(x)) || S.games.find(x => x !== g && x.status === "prepared" && mine(x));
  if (busy) return toast(`Bereits eingeteilt: ${busy.team1} / ${busy.team2}`);
  place(g, f); commit();
}
function place(g, f) {
  Object.assign(f, { team1: g.team1, team2: g.team2, score1: g.score1 ?? 0, score2: g.score2 ?? 0, status: "playing", timer: newTimer(mins()) });
  Object.assign(g, { status: "playing", field: f.number, score1: f.score1, score2: f.score2 });
}
function plan() {                               // Trockenlauf: welche Spiele kämen jetzt auf welches Feld?
  const pairs = [], used = new Set(), teams = new Set(S.fields.filter(f => f.team1).flatMap(f => [f.team1, f.team2]));
  const byRound = (a, b) => a.round - b.round || a.id - b.id;
  const free = f => !f.team1 && !used.has(f.number), ok = g => ![g.team1, g.team2].some(n => teams.has(n));
  const take = (g, f) => { pairs.push([g, f]); used.add(f.number); teams.add(g.team1); teams.add(g.team2); };
  S.games.filter(g => g.status === "prepared").sort(byRound).forEach(g => {       // 1) vorbereitete auf ihr reserviertes Feld
    const f = S.fields.find(x => x.number === g.field);
    if (f && free(f) && ok(g)) take(g, f);
  });
  const held = new Set(S.games.filter(g => g.status === "prepared" && !pairs.some(p => p[0] === g)).map(g => g.field));
  S.games.filter(g => g.status === "scheduled").sort(byRound).forEach(g => {      // 2) geplante auf freie Felder ihrer Gruppe
    const f = S.fields.find(x => free(x) && !held.has(x.number) && allowedOn(g, x));
    if (f && ok(g)) take(g, f);
  });
  return pairs;
}

function linkTeam(name, grp) {                  // neue Spiele gegen alle aus der Gruppe
  const mates = S.teams.filter(t => t.name !== name && (t.group || "") === grp).map(t => t.name);
  let r = Math.max(0, ...S.games.map(g => +g.round || 0));
  mates.forEach(o => S.games.push({ id: nextId(S.games), round: ++r, field: null, team1: name, team2: o, score1: null, score2: null, status: "scheduled", group: grp }));
  return mates.length;
}

const DEFAULT_PHASES = ["Gruppenphase", "Hauptphase", "K.-o.-Phase"];
const phaseName = n => S.phaseNames?.[n - 1] || DEFAULT_PHASES[n - 1] || `Phase ${n}`;
const KO_NAMES = { 2: "Finale", 4: "Halbfinale", 8: "Viertelfinale" }, PLATZ3 = "Spiel um Platz 3";

function buildGames() {                          // jeder gegen jeden je Gruppe (Kreismethode), nur aktive Teams
  const pools = {};
  S.teams.filter(t => !t.out).forEach(t => (pools[S.groups.some(g => g.name === t.group) ? t.group : ""] ??= []).push(t.name));
  const games = [], base = nextId(S.games);
  Object.entries(pools).forEach(([grp, names]) => {
    const a = [...names]; if (a.length % 2) a.push(null);
    const n = a.length;
    for (let r = 1; r < n; r++) {
      for (let i = 0; i < n / 2; i++) {
        const x = a[i], y = a[n - 1 - i];
        if (x && y) games.push({ id: base + games.length, round: r, field: null, team1: x, team2: y, score1: null, score2: null, status: "scheduled", group: grp });
      }
      a.splice(1, 0, a.pop());
    }
  });
  autoRounds(games, perRound(), 1);
  return games;
}

function koSeeds() {                             // laufende Phase: aktueller Stand, direkt nach "beste behalten": Ergebnis der letzten Phase
  if (S.games.some(g => g.phase === S.phase && !g.ko))
    return pools().flatMap(([n, m, fin]) => standings(m.filter(x => !S.teams.find(t => t.name === x)?.koOut), fin).map((r, i) => ({ name: r.name, group: n, rank: i + 1 })));
  const last = S.phases[S.phases.length - 1];
  return last ? last.rows.filter(r => r.result === "weiter" && !S.teams.find(t => t.name === r.name)?.out).map(r => ({ name: r.name, group: r.group, rank: r.rank })) : [];
}
function stdPairs(order) {                       // Bester gegen Schlechtesten; bei ungerader Zahl Freilos für den Besten
  const o = [...order], bye = o.length % 2 ? [o.shift()] : [], pairs = [];
  for (let i = 0; i < o.length / 2; i++) pairs.push([o[i], o[o.length - 1 - i]]);
  return { pairs, bye };
}
function koPairs(seeds) {                        // zwei Gruppen mit gleich vielen (geraden) Qualifikanten: über Kreuz
  const gl = [...new Set(seeds.map(x => x.group))], by = n => seeds.filter(x => x.group === n).sort((p, q) => p.rank - q.rank);
  const order = [...seeds].sort((p, q) => p.rank - q.rank || gl.indexOf(p.group) - gl.indexOf(q.group)).map(x => x.name);
  if (gl.length === 2) {
    const a = by(gl[0]), b = by(gl[1]), K = a.length;
    if (K === b.length && K % 2 === 0) {
      const pairs = [];
      for (let i = 0; i < K / 2; i++) pairs.push([a[i].name, b[K - 1 - i].name], [b[i].name, a[K - 1 - i].name]);
      return { order, pairs, bye: [] };
    }
  }
  return { order, ...stdPairs(order) };
}
function koMake({ pairs, bye }, third) {         // legt die Spiele einer K.-o.-Runde an (optional Spiel um Platz 3)
  const total = pairs.length * 2 + bye.length, name = KO_NAMES[total] || `K.-o.-Runde ${S.ko.round}`, games = [];
  const add = (x, y, nm) => games.push({ id: nextId(S.games) + games.length, round: 1, field: null, team1: x, team2: y, score1: null, score2: null, status: "scheduled", group: "K.-o.", ko: S.ko.round, koName: nm });
  pairs.forEach(([x, y]) => add(x, y, name));
  if (third) add(third[0], third[1], PLATZ3);
  S.ko.byes = bye;
  autoRounds(games, perRound(), Math.max(0, ...S.games.filter(g => g.phase === S.phase).map(g => +g.round || 0)) + 1);
  S.games.push(...games);
  return games.length;
}
let koWarn = "";
function koCheck() {                             // läuft nach jeder Änderung: Runde fertig -> nächste Runde bzw. Finale/Platz 3, Sieger
  const k = S.ko;
  if (!k?.active) return;
  const gs = S.games.filter(g => g.ko === k.round);
  if (!gs.length || gs.some(g => g.status !== "finished")) return;
  const draw = gs.find(g => g.score1 === g.score2);
  if (draw) {
    if (koWarn !== String(draw.id)) { koWarn = String(draw.id); toast(`K.-o.-Spiel ${draw.team1} – ${draw.team2} ist unentschieden. Bitte das Ergebnis korrigieren (✎).`); }
    return;
  }
  const res = g => g.score1 > g.score2 ? [g.team1, g.team2] : [g.team2, g.team1];      // [Sieger, Verlierer]
  const fin = gs.find(g => g.koName === "Finale");
  if (fin) {
    const tp = gs.find(g => g.koName === PLATZ3);
    Object.assign(k, { active: false, champion: res(fin)[0], second: res(fin)[1], third: tp ? res(tp)[0] : "", byes: [] });
    toast(`🏆 Sieger: ${k.champion}${k.third ? ` · 3. Platz: ${k.third}` : ""}`);
    return;
  }
  const win = gs.map(g => res(g)[0]), lose = gs.map(g => res(g)[1]);
  const alive = [...k.byes, ...win].sort((x, y) => k.seed[x] - k.seed[y]);
  const third = S.thirdPlace !== false && alive.length === 2 && lose.length === 2 && !k.byes.length ? lose : null;
  if (!third) S.teams.forEach(t => { if (lose.includes(t.name)) t.koOut = true; });
  k.round++; koMake(stdPairs(alive), third);
}

const A = {
  addField() { S.fields.push({ number: Math.max(0, ...S.fields.map(f => +f.number || 0)) + 1, ...clear({}) }); commit(); },
  delField(d) {
    const n = fld(d).number;
    S.games.forEach(g => { if (g.status === "prepared" && g.field === n) Object.assign(g, { status: "scheduled", field: null }); });
    S.groups.forEach(g => g.fields = g.fields.filter(x => x !== n));
    S.fields.splice(+d.i, 1); commit();
  },

  toggle(d) {
    const f = fld(d), t = f.timer;
    if (t.running) Object.assign(t, { seconds: secs(f), running: false, startedAt: null });
    else if (t.seconds > 0) Object.assign(t, { running: true, startedAt: Date.now() });
    commit();
  },
  time(d) { const f = fld(d), t = f.timer; t.seconds = Math.max(0, secs(f) + +d.d); if (t.running) t.startedAt = Date.now(); commit(); },
  resetTimer(d) { const f = fld(d); f.timer = newTimer(f.team1 ? mins() : 0); commit(); },

  score(d) {
    const f = fld(d), k = "score" + d.k, g = gameOf(f);
    f[k] = Math.max(0, f[k] + +d.d);
    if (g) { g.score1 = f.score1; g.score2 = f.score2; }
    commit();
  },
  finish(d) {
    const f = fld(d), g = gameOf(f);
    if (g) Object.assign(g, { status: "finished", score1: f.score1, score2: f.score2, field: null, playedOn: f.number });
    clear(f); commit();
  },
  cancelPlay(d) {
    const f = fld(d), g = gameOf(f);
    if (g) Object.assign(g, { status: "scheduled", score1: null, score2: null, field: null });
    clear(f); commit();
  },

  assign(d) {
    const g = gm(d), f = g.status === "prepared" && g.field != null ? S.fields.find(x => x.number === g.field) : freeFieldFor(g);
    return f ? put(g, f) : toast(`Alle ${L.vs}${g.group ? " von " + g.group : ""} sind belegt.`);
  },
  startAll() {                                   // 1. Druck: Spiele auf die Felder, 2. Druck: alle Uhren starten
    const pairs = plan();
    if (pairs.length) {
      pairs.forEach(([g, f]) => place(g, f)); commit();
      return toast(S.settings.minutes > 0 ? `${pairs.length} Spiele platziert. Nochmal drücken startet alle Uhren.` : `${pairs.length} Spiele platziert.`);
    }
    const stopped = S.fields.filter(f => f.team1 && !f.timer.running && f.timer.seconds > 0);
    if (!stopped.length) return toast("Nichts zu starten.");
    stopped.forEach(f => Object.assign(f.timer, { running: true, startedAt: Date.now() }));
    commit(); toast(`${stopped.length} Uhren gestartet.`);
  },
  start(d) {
    const g = S.games.find(x => x.id === +document.querySelector(`[data-pick="${d.i}"]`)?.value);
    return g ? put(g, fld(d)) : toast("Bitte ein Spiel wählen.");
  },
  prep(d) {                                      // Vorbereiten = Feld (der Gruppe) wird sofort zugewiesen
    const g = gm(d), mine = x => [x.team1, x.team2].some(n => n === g.team1 || n === g.team2);
    const busy = S.games.find(x => x !== g && (x.status === "prepared" || x.status === "playing") && mine(x));
    if (busy) return toast(`Bereits eingeteilt: ${busy.team1} / ${busy.team2}`);
    const f = freeFieldFor(g);
    if (!f) return toast(`Alle ${L.vs}${g.group ? " von " + g.group : ""} sind belegt oder reserviert.`);
    Object.assign(g, { status: "prepared", field: f.number }); commit();
  },
  unprep(d) { Object.assign(gm(d), { status: "scheduled", field: null }); commit(); },
  reopen(d) { Object.assign(gm(d), { status: "scheduled", score1: null, score2: null }); commit(); },
  edit(d) {
    const g = gm(d), m = (prompt("Ergebnis (z. B. 21:15)", `${g.score1 ?? 0}:${g.score2 ?? 0}`) || "").match(/^\s*(\d+)\s*:\s*(\d+)\s*$/);
    if (m) { g.score1 = +m[1]; g.score2 = +m[2]; commit(); }
  },
  delGame(d) { S.games.splice(S.games.indexOf(gm(d)), 1); commit(); },

  addGame() {
    if (S.teams.length < 2) return toast(`Mindestens zwei ${L.ps} nötig.`);
    ["#g1", "#g2"].forEach(s => $(s).innerHTML = S.teams.map(t => `<option>${esc(t.name)}</option>`).join(""));
    $("#g2").selectedIndex = 1; $("#game-form").hidden = false;
  },
  closeForm() { $("#game-form").hidden = true; },
  saveGame() {
    const a = $("#g1").value, b = $("#g2").value;
    if (a === b) return toast("Bitte zwei verschiedene Gegner wählen.");
    if (S.games.some(g => [g.team1, g.team2].sort().join() === [a, b].sort().join())) return toast("Dieses Spiel existiert schon.");
    S.games.push({ id: nextId(S.games), round: +$("#gr").value || 1, field: null, team1: a, team2: b, score1: null, score2: null, status: "scheduled", group: grpOf(a) === grpOf(b) ? grpOf(a) : "" });
    A.closeForm(); commit();
  },
  generate() {                                   // Spielplan der aktuellen Phase; frühere Phasen bleiben erhalten
    if (S.teams.filter(t => !t.out).length < 2) return toast(`Mindestens zwei ${L.ps} nötig.`);
    S.games = [...S.games.filter(g => g.phase !== S.phase), ...buildGames()];
    S.fields.forEach(clear); commit();
  },
  rounds() {
    const cur = S.games.filter(g => g.phase === S.phase), open = cur.filter(g => g.status === "scheduled" || g.status === "prepared");
    if (!open.length) return toast("Keine offenen Spiele.");
    const fixed = cur.filter(g => !open.includes(g)), start = Math.max(0, ...fixed.map(g => +g.round || 0)) + 1;
    autoRounds(open, perRound(), start, fixed); commit();
    toast(`Runden eingeteilt (${Math.max(...open.map(g => g.round)) - start + 1} Runden ab Runde ${start}).`);
  },
  preset(d) { S.settings = { ...PRESETS[d.p] }; labels(); fillSettings(); applyLabels(); commit(); },
  advance() {                                    // Phase abschließen: Tabellen sichern, nur die besten N je Tabelle bleiben
    const N = Math.max(0, +S.topN || 0);
    if (!N) return toast("Bitte oben „Beste pro Gruppe“ eingeben (größer als 0).");
    if (S.fields.some(f => f.team1)) return toast("Es laufen noch Spiele. Beende sie zuerst.");
    const ps = pools().map(([n, m, fin]) => ({ n, rows: standings(m, fin) })), keep = new Set(ps.flatMap(p => p.rows.slice(0, N).map(r => r.name)));
    S.phases.push({ phase: S.phase, name: phaseName(S.phase), closed: new Date().toISOString(), keep: N,
      rows: ps.flatMap(p => p.rows.map((r, i) => ({ group: p.n, rank: i + 1, ...r, result: keep.has(r.name) ? "weiter" : "ausgeschieden" }))) });
    const gone = S.teams.filter(t => !t.out && !keep.has(t.name));
    gone.forEach(t => t.out = true);
    S.games = S.games.filter(g => g.status === "finished");      // offene Spiele der abgeschlossenen Phase entfallen
    S.phase++; commit();
    toast(`${S.phases[S.phases.length - 1].name} abgeschlossen: ${keep.size} bleiben, ${gone.length} ausgeschieden.`);
  },
  newGroups() {                                  // Weitergekommene abwechselnd nach Platz in neue Gruppen, je Gruppe ein Spielort, eigener Spielplan
    if (!S.phases.length) return toast("Zuerst mit „Nur die besten behalten“ die Teilnehmer bestimmen.");
    if (S.games.some(g => g.phase === S.phase)) return toast("In dieser Phase gibt es schon Spiele.");
    const M = Math.max(1, +$("#ngCount").value || 2), prefix = $("#ngName").value.trim() || "Hauptgruppe";
    const last = S.phases[S.phases.length - 1], gorder = [...new Set(last.rows.map(r => r.group))];
    const q = last.rows.filter(r => r.result === "weiter" && S.teams.some(t => t.name === r.name && !t.out))
      .sort((a, b) => a.rank - b.rank || gorder.indexOf(a.group) - gorder.indexOf(b.group));
    if (q.length < 2) return toast(`Mindestens zwei ${L.ps} nötig.`);
    const names = Array.from({ length: M }, (_, i) => M === 1 ? "Finale" : `${prefix} ${String.fromCharCode(65 + i)}`), fs = S.fields.map(f => f.number);
    q.forEach((r, i) => { S.teams.find(t => t.name === r.name).group = names[i % M]; });
    S.groups = S.groups.filter(g => !names.includes(g.name) && S.teams.some(t => !t.out && t.group === g.name));
    names.forEach((n, i) => S.groups.push({ name: n, fields: M === 1 || !fs.length ? [] : [fs[i % fs.length]] }));
    S.games.push(...buildGames()); commit();
    toast(`${M === 1 ? "Gruppe „Finale“" : M + " Gruppen"} gebildet: ${q.length} ${L.ps}, ${S.games.filter(g => g.phase === S.phase).length} Spiele.`);
  },
  ko() {                                         // K.-o. jederzeit: offene Spiele der Phase entfallen, Setzliste nach aktuellem Stand
    if (S.ko?.active) return toast("Die K.-o.-Runde läuft bereits.");
    const seeds = koSeeds();
    if (seeds.length < 2) return toast("Zuerst mit „Nur die besten behalten“ die Teilnehmer bestimmen.");
    S.games = S.games.filter(g => !(g.phase === S.phase && !g.ko && ["scheduled", "prepared"].includes(g.status)));
    const { order, pairs, bye } = koPairs(seeds);
    S.teams.forEach(t => t.koOut = false);
    S.thirdPlace = $("#thirdPlace").checked;
    S.ko = { active: true, round: 1, seed: Object.fromEntries(order.map((n, i) => [n, i])), byes: [], champion: "", second: "", third: "" };
    const n = koMake({ pairs, bye }); commit();
    toast(`K.-o.-Runde gestartet: ${n} Spiele${bye.length ? `, Freilos: ${bye[0]}` : ""}.`);
  },
  importTeams() {                                // Zeilen: Nr/Name ; Spieler 1 ; Spieler 2 ; Gruppe (optional), getrennt durch Tab oder Semikolon
    let added = 0, skipped = 0;
    const fresh = [];
    $("#impTeams").value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
      const c = line.split(/\t|;/).map(x => x.trim());
      if (/^(team|name|nr\.?|nummer)$/i.test(c[0])) return;
      const name = /^\d+$/.test(c[0]) ? `${L.p} ${c[0]}` : c[0], grp = c[3] || "";
      if (!name) return;
      if (S.teams.some(t => t.name.toLowerCase() === name.toLowerCase())) { skipped++; return; }
      if (grp && !S.groups.some(g => g.name === grp)) { const ng = { name: grp, fields: [] }; fresh.push(ng); S.groups.push(ng); }
      S.teams.push({ id: nextId(S.teams), name, group: grp, out: false, players: [c[1], c[2]].filter(Boolean) });
      added++;
    });
    S.groups.sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));      // Gruppe 1, 2, … statt Reihenfolge des Auftretens
    fresh.forEach(g => {                                                                  // "Gruppe 3" -> Spielort 3, sonst der Reihe nach
      const m = g.name.match(/(\d+)\s*$/), f = (m && S.fields.find(x => x.number === +m[1])) || S.fields[S.groups.indexOf(g)];
      g.fields = f ? [f.number] : [];
    });
    $("#impTeams").value = ""; commit();
    toast(`${added} importiert${skipped ? `, ${skipped} übersprungen (Name existiert schon)` : ""}.`);
  },
  importSchedule() {                             // Zeilen: Runde ; Team A ; Team B  (Team = Nummer/Name oder „Sieger Gruppe 1“, „Zweiter Gruppe 4“)
    const last = S.phases[S.phases.length - 1], RANKS = ["sieger", "zweiter", "dritter", "vierter"];
    const find = ref => {
      const m = ref.match(/^(Sieger|Zweiter|Dritter|Vierter)\s+(.+)$/i);
      if (m) return last?.rows.find(r => r.group.toLowerCase() === m[2].trim().toLowerCase() && r.rank === RANKS.indexOf(m[1].toLowerCase()) + 1)?.name;
      const n = /^\d+$/.test(ref) ? `${L.p} ${ref}` : ref;
      return S.teams.find(t => t.name.toLowerCase() === n.toLowerCase())?.name;
    };
    const rows = [], bad = [];
    $("#impSchedule").value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
      const c = line.split(/\t|;/).map(x => x.trim());
      if (!/^\d+$/.test(c[0])) return;
      const a = find(c[1] || ""), b = find(c[2] || "");
      if (!a || !b) bad.push(line); else rows.push([+c[0], a, b]);
    });
    if (bad.length) return toast(`Nicht erkannt (${bad.length}): ${bad[0]}`);
    if (!rows.length) return toast("Keine Spiele erkannt. Format: Runde;Team A;Team B");
    S.games = S.games.filter(g => g.phase !== S.phase); S.fields.forEach(clear);
    rows.forEach(([r, a, b]) => S.games.push({ id: nextId(S.games), round: r, field: null, team1: a, team2: b, score1: null, score2: null, status: "scheduled", group: grpOf(a) === grpOf(b) ? grpOf(a) : "" }));
    $("#impSchedule").value = ""; commit();
    toast(`${rows.length} Spiele importiert (${phaseName(S.phase)}).`);
  },
  resume() { S.teams.forEach(t => t.out = false); commit(); toast("Alle wieder zugelassen. Gelöschte Spiele bleiben gelöscht."); },
  exportPhases, exportGames,
  exportAll() { exportPhases(); setTimeout(exportGames, 400); },
  addGroup() {
    const el = $("#gname"), name = el.value.trim() || "Gruppe " + String.fromCharCode(65 + S.groups.length);
    if (S.groups.some(g => g.name === name)) return toast("Diesen Gruppennamen gibt es schon.");
    S.groups.push({ name, fields: [] }); el.value = ""; commit();
  },
  delGroup(d) {
    const name = S.groups[+d.i].name;
    S.teams.forEach(t => { if (t.group === name) t.group = ""; });
    S.games.forEach(g => { if (g.group === name) g.group = ""; });
    S.groups.splice(+d.i, 1); commit();
  },
  autoGroups() {                                 // zufällig gleichmäßig verteilen, Felder aufteilen
    if (!S.teams.length) return toast(`Noch keine ${L.ps}.`);
    const n = Math.max(1, Math.min(+$("#gcount").value || 2, S.teams.length)), idx = S.teams.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    S.groups = Array.from({ length: n }, (_, i) => ({ name: "Gruppe " + String.fromCharCode(65 + i), fields: [] }));
    idx.forEach((ti, k) => S.teams[ti].group = S.groups[k % n].name);
    const fs = S.fields.map(f => f.number);
    S.groups.forEach((g, i) => g.fields = fs.length >= n ? fs.filter((_, k) => k % n === i) : fs.length ? [fs[i % fs.length]] : []);
    toast("Gruppen verteilt. Im Spielplan jetzt „Alle Spiele generieren“.");
    commit();
  },
  setGroup(id, grp) {
    const t = S.teams.find(x => x.id === +id);
    if ((t.group || "") === grp) return;
    if (S.fields.some(f => f.team1 === t.name || f.team2 === t.name)) { render(); return toast("Aktuell im Spiel. Beende zuerst das Spiel."); }
    t.group = grp;
    if (S.games.length) {
      S.games = S.games.filter(g => !(["scheduled", "prepared"].includes(g.status) && (g.team1 === t.name || g.team2 === t.name)));
      linkTeam(t.name, grp);
    }
    commit();
  },
  addTeam() {
    const name = $("#tname").value.trim();
    if (!name) return toast("Bitte einen Namen eingeben.");
    if (S.teams.some(t => t.name.toLowerCase() === name.toLowerCase())) return toast("Dieser Name existiert schon.");
    S.teams.push({ id: nextId(S.teams), name, group: "", players: $("#tplayers").value.split(",").map(p => p.trim()).filter(Boolean) });
    if (S.games.length) { const n = linkTeam(name, ""); if (n) toast(`${n} neue Spiele für „${name}“ hinzugefügt.`); }
    $("#tname").value = $("#tplayers").value = ""; commit();
  },
  delTeam(d) {
    const t = S.teams.find(x => x.id === +d.id);
    if (S.fields.some(f => f.team1 === t.name || f.team2 === t.name)) return toast("Aktuell im Spiel. Beende zuerst das Spiel.");
    S.games = S.games.filter(g => !(g.status === "scheduled" || g.status === "prepared") || (g.team1 !== t.name && g.team2 !== t.name));
    S.teams.splice(S.teams.indexOf(t), 1); commit();
  },
};

document.addEventListener("click", e => {
  const b = e.target.closest("[data-a]");
  if (!b || !S) return;
  const a = b.dataset.a;
  if (["delField", "delGame", "delTeam", "delGroup", "advance", "ko"].includes(a) || (["generate", "importSchedule"].includes(a) && S.games.some(g => g.phase === S.phase))) {
    if (!b.classList.contains("armed")) {
      b._old = b.textContent; b.textContent = "Sicher?"; b.classList.add("armed");
      b._t = setTimeout(() => { b.textContent = b._old; b.classList.remove("armed"); }, 3000);
      return;
    }
    clearTimeout(b._t); b.textContent = b._old; b.classList.remove("armed");
  }
  try { A[a]?.(b.dataset); } catch (err) { toast("Fehler: " + err.message); }
});
["title", "subtitle", "round"].forEach(k => $("#" + k).addEventListener("input", e => { if (S) { S[k] = k === "round" ? +e.target.value || 1 : e.target.value; save(); } }));
document.addEventListener("click", e => { const t = e.target.closest("[data-tab]"); if (t) showTab(t.dataset.tab); });
$("#perRound").addEventListener("input", e => { if (S) { S.perRound = +e.target.value || 1; save(); } });
$("#autoRound").addEventListener("change", e => { if (!S) return; S.autoRound = e.target.checked; $("#round").disabled = S.autoRound; syncRound(); save(); });
$("#settings").addEventListener("input", e => {
  const k = e.target.dataset.s;
  if (!k || !S) return;
  const v = e.target.value.trim();
  S.settings[k] = typeof DEFAULTS[k] === "number" ? (v === "" ? 0 : +v) : (v || DEFAULTS[k]);
  labels(); applyLabels(); hint(); render(); save();
});
document.addEventListener("change", e => {
  const t = e.target, d = t.dataset;
  if (!S) return;
  if (d.gname !== undefined) {
    const i = +d.gname, v = t.value.trim(), old = S.groups[i].name;
    if (!v || S.groups.some((g, j) => j !== i && g.name === v)) { t.value = old; return toast("Name leer oder schon vergeben."); }
    S.groups[i].name = v;
    S.teams.forEach(x => { if (x.group === old) x.group = v; }); S.games.forEach(x => { if (x.group === old) x.group = v; });
    commit();
  } else if (d.gf !== undefined) {
    const g = S.groups[+d.gf], n = +t.value;
    g.fields = t.checked ? [...new Set([...g.fields, n])].sort((a, b) => a - b) : g.fields.filter(x => x !== n);
    save();
  } else if (d.grp !== undefined) A.setGroup(d.grp, t.value);
});
$("#topN").addEventListener("input", e => { if (S) { S.topN = Math.max(0, +e.target.value || 0); renderTable(); save(); } });
$("#topOnly").addEventListener("change", e => { if (S) { S.topOnly = e.target.checked; renderTable(); save(); } });
$("#phaseName").addEventListener("input", e => { if (S) { (S.phaseNames ??= [])[S.phase - 1] = e.target.value.trim(); renderTable(); save(); } });
$("#thirdPlace").addEventListener("change", e => { if (S) { S.thirdPlace = e.target.checked; save(); } });
$("#phaseView").addEventListener("change", e => { viewPhase = +e.target.value; renderTable(); });
setInterval(() => S && document.querySelectorAll(".timer").forEach(el => { const f = S.fields[+el.dataset.n]; if (f) el.textContent = fmt(secs(f)); }), 250);
load();
