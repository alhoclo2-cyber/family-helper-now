// Restrictions de démonstration uniquement : aucun droit serveur ni donnée réelle modifiés.
import { useEffect, useMemo, useState } from "react";
import { createExitArchive } from "./archive";
import { sendSimulatedEmail } from "./simulatedEmails";
import { CLOSURE_REMINDER_MS, ARCHIVE_RETENTION_YEARS, emptyRestriction, transitionRestriction, type CompanionRestriction, type RestrictionAction } from "./companionRestrictionModel";
export * from "./companionRestrictionModel";
const KEY = "solelia-mandataire-restrictions";
const EVT = "solelia-mandataire-restrictions-changed";
const DEMO_LINKS_KEY = "solelia-mandataire-demo-links";
const DEMO_COMPANION_IDS = new Set(["c1", "c2", "c3", "c4"]);

export function readRestrictions(): Record<string, CompanionRestriction> {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
}

function readDemoLinks(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const value = JSON.parse(localStorage.getItem(DEMO_LINKS_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function writeRestrictions(all: Record<string, CompanionRestriction>) {
  localStorage.setItem(KEY, JSON.stringify(all));
  window.dispatchEvent(new Event(EVT));
}

function save(id: string, s: CompanionRestriction) {
  const all = readRestrictions();
  all[id] = s;
  const demoId = readDemoLinks()[id];
  if (demoId) all[demoId] = { ...s };
  writeRestrictions(all);
}

export function isCompanionVisible(id: string): boolean {
  const status = readRestrictions()[id]?.status;
  return !status || status === "active";
}

// Sélecteur temporaire, réservé aux tests avec les quatre compagnons de démonstration.
export function setCompanionDemoLink(userId: string, demoId: string | null) {
  if (demoId && !DEMO_COMPANION_IDS.has(demoId)) throw new Error("Compagnon de démonstration inconnu.");
  const links = readDemoLinks();
  const all = readRestrictions();
  const previous = links[userId];
  if (previous) delete all[previous];
  for (const [linkedUser, linkedDemo] of Object.entries(links)) {
    if (linkedUser === userId || (demoId && linkedDemo === demoId)) delete links[linkedUser];
  }
  if (demoId) {
    links[userId] = demoId;
    all[demoId] = { ...(all[userId] ?? emptyRestriction()) };
  }
  localStorage.setItem(DEMO_LINKS_KEY, JSON.stringify(links));
  writeRestrictions(all);
}

export function changeRestriction(id: string, action: RestrictionAction, actor: string, reason = "", email = "") {
  const s = readRestrictions()[id] ?? emptyRestriction();
  const next = transitionRestriction(s, action, actor, reason, Date.now());
  next.email = email || s.email;
  save(id, next);
  if (action === "closure_requested") sendSimulatedEmail("companion_closure_confirmation", next.email, { date: next.closureAt, reason: next.reason });
}

const running = new Set<string>();
export async function processRestrictionDeadlines() {
  const linkedDemoIds = new Set(Object.values(readDemoLinks()));
  for (const [id, s] of Object.entries(readRestrictions())) {
    if (linkedDemoIds.has(id) || s.status !== "closure_pending" || s.closureAt == null || running.has(id)) continue;
    const now = Date.now();
    if (now < s.closureAt && now >= s.closureAt - CLOSURE_REMINDER_MS && !s.reminderAt) {
      save(id, { ...s, reminderAt: now });
      sendSimulatedEmail("companion_closure_reminder", s.email, { date: s.closureAt });
    }
    if (now >= s.closureAt) {
      running.add(id);
      try {
        await createExitArchive({ userId: id, email: s.email, role: "companion", retentionYears: ARCHIVE_RETENTION_YEARS });
        const current = readRestrictions()[id];
        if (current?.status === "closure_pending" && current.closureAt === s.closureAt) {
          changeRestriction(id, "closure_effective", "Système (simulation)");
        }
      } finally { running.delete(id); }
    }
  }
}

export function useCompanionRestrictions() {
  const [all, setAll] = useState<Record<string, CompanionRestriction>>({});
  useEffect(() => {
    const sync = () => setAll(readRestrictions());
    sync();
    window.addEventListener(EVT, sync); window.addEventListener("storage", sync);
    const tick = () => { void processRestrictionDeadlines().catch(() => {}); };
    tick(); const timer = setInterval(tick, 30_000);
    return () => { clearInterval(timer); window.removeEventListener(EVT, sync); window.removeEventListener("storage", sync); };
  }, []);
  return all;
}

export function useVisibleCompanions<T extends { id: string }>(list: T[]): T[] {
  const all = useCompanionRestrictions();
  return useMemo(() => list.filter(({ id }) => {
    const status = all[id]?.status;
    return !status || status === "active";
  }), [list, all]);
}
