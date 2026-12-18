// Récupère les matchs du soir NBA et calcule les stats des joueurs (données ESPN).
import { writeFileSync, mkdirSync } from "node:fs";

const SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba";
const MARCHES = [["PTS", "Points", 10], ["REB", "Rebonds", 5], ["AST", "Passes", 4], ["3PM", "3 points", 2]];
const TAUX = 0.8, NB = 10;

const get = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};
const jourET = (decalage = 0) => {
  const d = new Date(Date.now() + decalage * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d).replaceAll("-", "");
};

async function soiree() {
  for (let i = 0; i < 4; i++) {
    const events = (await get(`${SITE}/scoreboard?dates=${jourET(i)}`)).events || [];
    const aVenir = events.filter((e) => e.status.type.state !== "post");
    if (aVenir.length) return { events: aVenir, veille: await get(`${SITE}/scoreboard?dates=${jourET(i - 1)}`) };
  }
  return { events: [], veille: { events: [] } };
}

async function journal(id, saison) {
  const log = await get(`${WEB}/athletes/${id}/gamelog?season=${saison}`);
  const matchs = [];
  for (const t of log.seasonTypes || []) {
    if ((t.displayName || "").includes("Preseason")) continue;
    for (const c of t.categories || []) for (const m of c.events || []) {
      const info = log.events?.[m.eventId];
      if (!info) continue;
      const v = Object.fromEntries(log.labels.map((l, i) => [l, m.stats[i]]));
      matchs.push({ date: info.gameDate, PTS: +v.PTS, REB: +v.REB, AST: +v.AST, "3PM": +String(v["3PT"]).split("-")[0] });
    }
  }
  return matchs.sort((a, b) => b.date.localeCompare(a.date));
}

async function pool(items, n, fn) {
  const sortie = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; try { sortie[k] = await fn(items[k]); } catch { sortie[k] = null; } }
  }));
  return sortie;
}

const { events, veille } = await soiree();
const hier = new Set(veille.events.flatMap((e) => e.competitions[0].competitors.map((c) => c.team.abbreviation)));
let blesses = {};
try {
  for (const t of (await get(`${SITE}/injuries`)).injuries) for (const i of t.injuries) blesses[i.athlete.displayName] = i.status;
} catch { /* liste indisponible */ }

const maintenant = new Date();
const saison = maintenant.getMonth() >= 9 ? maintenant.getFullYear() + 1 : maintenant.getFullYear();
const jeux = [];
for (const e of events) {
  const c = e.competitions[0].competitors;
  const dom = c.find((x) => x.homeAway === "home").team, ext = c.find((x) => x.homeAway === "away").team;
  const joueurs = [];
  for (const t of [dom, ext]) {
    const roster = (await get(`${SITE}/teams/${t.id}/roster`)).athletes || [];
    for (const p of roster) {
      const statut = (blesses[p.fullName] || "").toLowerCase();
      if (["out", "injured reserve", "suspension", "doubtful"].includes(statut)) continue;
      joueurs.push({ id: p.id, nom: p.fullName, equipe: t.abbreviation, incertain: statut !== "" });
    }
  }
  const logs = await pool(joueurs, 8, (j) => journal(j.id, saison));
  const choix = [];
  joueurs.forEach((j, i) => {
    const m = logs[i];
    if (!m || m.length < NB || Date.now() - new Date(m[0].date) > 10 * 864e5) return;
    for (const [cle, nom, plancher] of MARCHES) {
      const v = m.slice(0, NB).map((x) => x[cle]);
      const k = Math.ceil(TAUX * NB);
      const ligne = [...v].sort((a, b) => b - a)[k - 1];
      if (ligne < plancher) continue;
      choix.push({
        nom: j.nom, equipe: j.equipe, marche: nom, ligne: ligne - 0.5,
        reussis: v.filter((x) => x >= ligne).length, n: NB,
        seq: v.map((x) => (x >= ligne ? 1 : 0)),
        trente: m.slice(0, 30).map((x) => x[cle]),
        drapeau: j.incertain ? "Incertain" : hier.has(j.equipe) ? "Back-to-back" : "",
      });
    }
  });
  choix.sort((a, b) => b.ligne - a.ligne);
  jeux.push({ ext: ext.abbreviation, dom: dom.abbreviation, heure: e.date, joueurs: choix.slice(0, 6) });
}
mkdirSync("data", { recursive: true });
writeFileSync("data/soiree.json", JSON.stringify({ misAJour: new Date().toISOString(), jeux }));
console.log(`${jeux.length} matchs écrits`);
