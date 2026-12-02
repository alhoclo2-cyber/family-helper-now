// Simple in-memory store shared across the app for the demo flow.
import { useRef, useSyncExternalStore } from "react";
import { checkArrival, type Arrival } from "./arrival";
import { sendSimulatedEmail } from "./simulatedEmails";
import { cachedInForceContract, cachedRequestRestConflict } from "./contractCalendar";
import { isCompanionVisible } from "./companionRestrictions";

// Délai laissé au particulier pour confirmer ou refuser un compagnon (Besoin rapidement).
export const FAMILY_RESPONSE_DELAY_MS = 5 * 60_000;

export type NeedType =
  | "Présence et Compagnie"
  | "Courses urgentes"
  | "Pharmacie"
  | "Aide à la préparation des repas"
  | "Ménage / rangement intérieur"
  | "Jardinage extérieur"
  | "Rangement extérieur"
  | "Petit bricolage"
  | "Aide administrative"
  | "Accompagnement d'un adulte"
  | "Enfants de plus de 3 ans"
  | "Sortir ou nourrir animal de compagnie"
  | "Retrait ou dépôt d'un colis"
  | "Garde d'enfants"
  | "Aide aux devoirs";

export type Companion = {
  id: string;
  firstName: string;
  lastInitial?: string; // initiale du nom (affichage « Prénom X. »)
  registrationNumber?: number; // numéro d'inscription Solélia (fictif en démo)
  photo: string;
  rating: number;
  missions: number;
  thumbs: number;
  distanceKm: number;
  radiusKm: number;
  city: string;
  cesuActive: boolean; // compte CESU+ Avance Immédiate actif
  hourlyRate: number; // salaire net horaire conseillé (congés payés inclus)
  missedCount: number; // nombre de RDV non honorés, visible par les familles
  unavailabilitySlots: UnavailabilitySlot[]; // plages hebdomadaires d'INDISPONIBILITÉ (vide = disponible)
};

export type UnavailabilitySlot = {
  day: number; // 0 = dimanche ... 6 = samedi
  start: string; // "HH:MM"
  end: string; // "HH:MM"
};

export const COMPANIONS: Companion[] = [
  { id: "c1", lastInitial: "M", registrationNumber: 1, firstName: "Léa", photo: "https://i.pravatar.cc/200?img=47", rating: 4.9, missions: 8, thumbs: 7, distanceKm: 1.2, radiusKm: 3, city: "Paris", cesuActive: true, hourlyRate: 11.5, missedCount: 0, unavailabilitySlots: [] },
  { id: "c2", lastInitial: "D", registrationNumber: 2, firstName: "Thomas", photo: "https://i.pravatar.cc/200?img=12", rating: 4.8, missions: 34, thumbs: 29, distanceKm: 2.4, radiusKm: 5, city: "Paris", cesuActive: false, hourlyRate: 11.5, missedCount: 0, unavailabilitySlots: [{ day: 3, start: "08:00", end: "11:00" }] },
  { id: "c3", lastInitial: "R", registrationNumber: 3, firstName: "Camille", photo: "https://i.pravatar.cc/200?img=32", rating: 5.0, missions: 96, thumbs: 88, distanceKm: 4.1, radiusKm: 8, city: "Paris", cesuActive: true, hourlyRate: 11.5, missedCount: 0, unavailabilitySlots: [{ day: 0, start: "00:00", end: "23:59" }] },
  { id: "c4", lastInitial: "B", registrationNumber: 4, firstName: "Malik", photo: "https://i.pravatar.cc/200?img=15", rating: 4.9, missions: 212, thumbs: 197, distanceKm: 2.9, radiusKm: 6, city: "Paris", cesuActive: true, hourlyRate: 12, missedCount: 0, unavailabilitySlots: [] },
];

export type ExperienceBadge = {
  label: string;
  emoji: string;
  min: number;
  max: number | null;
};

export const EXPERIENCE_BADGES: ExperienceBadge[] = [
  { label: "Nouveau compagnon", emoji: "🌱", min: 1, max: 9 },
  { label: "Compagnon régulier", emoji: "🤝", min: 10, max: 49 },
  { label: "Compagnon confirmé", emoji: "⭐", min: 50, max: 99 },
  { label: "Compagnon expert", emoji: "🏅", min: 100, max: 149 },
  { label: "Compagnon d'élite", emoji: "👑", min: 150, max: null },
];

export function experienceBadge(missions: number): ExperienceBadge {
  return (
    EXPERIENCE_BADGES.find((b) => missions >= b.min && (b.max === null || missions <= b.max)) ??
    EXPERIENCE_BADGES[0]
  );
}

export type Request = {
  id: string;
  need: NeedType;
  address: string;
  city: string;
  phone: string;
  seniorName: string;
  createdAt: number;
  scheduledAt?: number | null; // null/undefined => ASAP (urgence)
  flow?: "sos" | "scheduled";
  preferredCompanionId?: string; // parcours RDV : compagnon choisi par son nom
  autoSearch?: boolean; // parcours RDV : recherche automatique à proximité
  acknowledged?: boolean; // le client a cliqué sur « C'est noté ! »
  familyNotifiedAt?: number; // notification simulée unique pour l'acceptation actuelle
  contractId?: string; // contrat de travail signé par l'employeur, lié à cette mission
  contractAnswerDeadline?: number; // échéance de réponse du compagnon au contrat
  contractEndedNotice?: "refused" | "expired"; // le compagnon n'a pas donné suite au contrat
  thumbsGiven?: boolean; // pouce levé attribué en fin de prestation
  declinedBy?: string[]; // compagnons ayant refusé
  durationHours?: number; // durée demandée
  salaryNetHourly?: number; // salaire net horaire effectivement choisi à l'étape carte
  parcelWeight?: string; // pour "Retrait ou dépôt d'un colis"
  parcelSize?: string;
  childLevel?: string; // niveau scolaire pour l'aide aux devoirs
  childClass?: string; // classe précise (CP, 5e, Terminale…)
  childAge?: string; // âge de l'enfant (services enfants, 3 ans minimum)
  childAges?: string[]; // âges des enfants (garde / accompagnement multi-enfants)
  childrenCount?: string; // nombre d'enfants pour la garde
  escortDestination?: string; // destination pour l'accompagnement d'un enfant
  escortDetail?: string; // précision libre ("Autre")
  otherDetail?: string; // conservé pour la compatibilité avec les anciennes demandes
  extraInfo?: string; // informations complémentaires libres (tous services) : code d'entrée, étage…
  missionInfo?: string; // précisions libres concernant la mission (tous services)
  continuityCertified?: boolean; // services extérieurs : continuité de l'aide à domicile
  status: "searching" | "accepted" | "cancelled";
  cancelledBy?: "family" | "companion" | "system";
  cancelCode?: "no_response" | "out_of_hours"; // annulation automatique
  refusedNotices?: { companionId: string; companionName: string; reason: string; createdAt: number; seen?: boolean }[]; // refus du compagnon par le particulier
  refunded?: boolean;
  refundAmount?: number; // remboursement partiel simulé (annulation RDV à moins de 24 h)
  refundReason?: string;
  paid?: boolean; // paiement du forfait effectué OU carte enregistrée (le RDV est alors confirmé)
  deferredCharge?: boolean; // RDV à plus de 24 h : carte enregistrée, débit des 6 € différé
  scheduledChargeAt?: number; // date/heure prévue du débit des frais de service (J-24 h)
  cancelReason?: string; // motif final retenu pour l'annulation par la famille
  companionCancelNotice?: { companionName: string; reason: string } | null; // dernier motif d'un compagnon qui s'est désisté
  student?: Companion;
  acceptedAt?: number; // heure d'acceptation par le compagnon
  arrivalAt?: number;
  travelMinutes?: number;
  completion?: "pending" | "validated" | "auto_validated" | "problem";
  familyValidatedAt?: number;
  companionValidatedAt?: number;
  hoursToDeclare?: number; // heures réservées à déclarer (jamais modifiables)
  problemReport?: { by: "family" | "companion"; reason: string; createdAt: number };
  incidents?: { by: "family" | "companion"; reason: string; detail?: string; createdAt: number }[]; // signalements d'incident (trace uniquement)
  remindersSent?: { preEnd?: number; end?: number; h24?: number; auto?: number };
  declaredAt?: number; // date de déclaration par Solélia Accompagnement
  soleliaNote?: string; // note interne Mandataire
  contractChoiceRequired?: boolean; // recherche auto : aucun compagnon éligible, le particulier doit choisir lui-même
  demo?: boolean; // mission fictive du Mode test Compagnon (jamais visible côté particulier)
  distanceKm?: number; // distance depuis le domicile du compagnon (missions de test)
};

function finalizeCompletion(r: Request, completion: "validated" | "auto_validated"): Request {
  if (r.student) {
    const c = COMPANIONS.find((x) => x.id === r.student!.id);
    if (c) c.missions += 1;
  }
  return { ...r, completion, hoursToDeclare: r.durationHours ?? 1 };
}
const isClosed = (r: Request) =>
  r.completion === "validated" || r.completion === "auto_validated" || r.completion === "problem";


const seedStudents = COMPANIONS;


let state: {
  requests: Request[];
  currentRequestId: string | null;
} = {
  requests: [
    {
      id: "seed-1",
      demo: true,
      need: "Pharmacie",
      address: "12 rue des Lilas, 75014 Paris",
      city: "Paris 14e",
      phone: "06 12 34 56 78",
      seniorName: "Mme Dubois",
      createdAt: Date.now() - 60_000,
      status: "searching",
    },
    {
      id: "seed-2",
      demo: true,
      need: "Présence et Compagnie",
      address: "3 avenue Foch, 69006 Lyon",
      city: "Lyon 6e",
      phone: "06 98 76 54 32",
      seniorName: "M. Martin",
      createdAt: Date.now() - 180_000,
      status: "searching",
    },
  ],
  currentRequestId: null,
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Mission commencée : début = scheduledAt (RDV) ou acceptedAt + 30 min (Besoin rapidement). */
export function missionStartedFor(r: Request, now = Date.now()): boolean {
  const start = r.scheduledAt ?? r.arrivalAt ?? (r.acceptedAt != null ? r.acceptedAt + 30 * 60_000 : null);
  return start != null && now >= start;
}
const LOCKED_FIELDS = ["scheduledAt", "arrivalAt", "travelMinutes", "durationHours", "address", "need", "salaryNetHourly"] as const;
const isLocked = (r: Request) => r.status === "cancelled" || missionStartedFor(r);
const findReq = (id: string) => state.requests.find((r) => r.id === id);

export const store = {
  getState: () => state,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  createRequest: (data: Omit<Request, "id" | "createdAt" | "status" | "seniorName" | "city"> & { id?: string }) => {
    const id = data.id ?? `req-${Date.now()}`;
    const city = data.address.split(",").pop()?.trim() || "Ville inconnue";
    const req: Request = {
      ...data,
      durationHours: Math.max(1, Number.isFinite(data.durationHours) ? (data.durationHours as number) : 1),
      id,
      createdAt: Date.now(),
      status: "searching",
      seniorName: "Vous",
      city,
    };
    state = { ...state, requests: [req, ...state.requests], currentRequestId: id };
    emit();
    return id;
  },
  updateRequest: (id: string, patch: Partial<Omit<Request, "id" | "createdAt" | "status" | "student">>) => {
    const cur = findReq(id);
    if (cur && isLocked(cur)) {
      const p = { ...patch } as Record<string, unknown>;
      for (const k of LOCKED_FIELDS) delete p[k];
      patch = p as typeof patch;
    }
    const target = patch.scheduledAt ?? patch.arrivalAt ?? cur?.scheduledAt ?? cur?.arrivalAt;
    const companionRef = cur?.student?.id ?? cur?.preferredCompanionId;
    if (target && companionRef && cachedRequestRestConflict(companionRef, target, cur?.contractId)) return;
    state = {
      ...state,
      requests: state.requests.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    };
    emit();
  },
  // Premier répondant : verrouille la mission. Renvoie false si déjà attribuée.
  acceptRequest: (id: string, studentIdx = 0, as?: Companion, arrival?: Arrival) => {
    const req = state.requests.find((r) => r.id === id);
    if (!req || req.status !== "searching") return false;
    const acceptedAt = Date.now();
    if (!req.scheduledAt && arrival && !checkArrival({ ...arrival, durationHours: req.durationHours ?? 1, now: acceptedAt }).ok) return false;
    const visibleStudents = seedStudents.filter((c) => isCompanionVisible(c.id));
    const companion = as ?? visibleStudents[studentIdx % visibleStudents.length];
    if (!companion || !isCompanionVisible(companion.id)) return false;
    if (cachedRequestRestConflict(companion.id, req.scheduledAt ?? arrival?.arrivalAt ?? acceptedAt, req.contractId)) return false;
    const start = req.scheduledAt ?? arrival?.arrivalAt ?? req.arrivalAt;
    const fallbackContractId = req.contractAnswerDeadline != null ? req.contractId : undefined;
    const contractId = start != null ? cachedInForceContract(companion.id, start)?.id ?? fallbackContractId : fallbackContractId;
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, status: "accepted" as const, student: companion, acceptedAt, contractId, ...(!req.scheduledAt ? arrival : undefined) } : r,
      ),
    };
    emit();
    store.notifyFamilyAcceptance(id);
    return true;
  },
  acceptRequestBy: (id: string, companionId: string, arrival?: Arrival) => {
    const req = state.requests.find((r) => r.id === id);
    if (!req || req.status !== "searching") return false;
    const companion = COMPANIONS.find((c) => c.id === companionId) ?? COMPANIONS[0];
    if (!companion || !isCompanionVisible(companion.id)) return false;
    if (cachedRequestRestConflict(companion.id, req.scheduledAt ?? arrival?.arrivalAt ?? Date.now(), req.contractId)) return false;
    const acceptedAt = Date.now();
    if (!req.scheduledAt && arrival && !checkArrival({ ...arrival, durationHours: req.durationHours ?? 1, now: acceptedAt }).ok) return false;
    const start = req.scheduledAt ?? arrival?.arrivalAt ?? req.arrivalAt;
    const fallbackContractId = req.contractAnswerDeadline != null ? req.contractId : undefined;
    const contractId = start != null ? cachedInForceContract(companion.id, start)?.id ?? fallbackContractId : fallbackContractId;
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, status: "accepted" as const, student: companion, acceptedAt, contractId, ...(!req.scheduledAt ? arrival : undefined) } : r,
      ),
    };
    emit();
    store.notifyFamilyAcceptance(id);
    return true;
  },
  notifyFamilyAcceptance: (id: string) => {
    const req = findReq(id);
    if (!req || req.demo || req.scheduledAt || req.status !== "accepted" || req.acknowledged || req.familyNotifiedAt != null) return;
    if (typeof window === "undefined") return;
    const familyNotifiedAt = Date.now();
    state = { ...state, requests: state.requests.map((r) => r.id === id ? { ...r, familyNotifiedAt } : r) };
    sendSimulatedEmail("family_acceptance_notification", undefined);
    emit();
  },
  declineRequest: (id: string, companionId: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, declinedBy: [...(r.declinedBy ?? []), companionId] } : r,
      ),
    };
    emit();
  },
  // Le particulier refuse le compagnon qui a accepté : la demande repart en recherche
  // (sans frais ni annulation), le compagnon refusé ne la revoit plus.
  refuseCompanion: (id: string, reason: string) => {
    const req = findReq(id);
    if (!req || req.status !== "accepted" || !req.student) return;
    const companion = req.student;
    sendSimulatedEmail("companion_refused", undefined, { need: req.need, reason, companionName: companion.firstName });
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id
          ? {
              ...r,
              status: "searching" as const,
              student: undefined,
              acceptedAt: undefined,
              arrivalAt: undefined,
              travelMinutes: undefined,
              familyNotifiedAt: undefined,
              declinedBy: [...(r.declinedBy ?? []), companion.id],
              refusedNotices: [
                ...(r.refusedNotices ?? []),
                { companionId: companion.id, companionName: companion.firstName, reason, createdAt: Date.now() },
              ],
            }
          : r,
      ),
    };
    emit();
  },
  // Le compagnon a refusé le contrat ou laissé passer le délai : la demande repart
  // en recherche (compagnon exclu), le binôme est libéré côté contrat.
  releaseContractRequest: (id: string, companionId: string, outcome: "refused" | "expired", notify = true) => {
    const req = findReq(id);
    if (!req || !req.contractId) return;
    if (notify) {
      sendSimulatedEmail(outcome === "refused" ? "contract_refused" : "contract_expired", undefined, { need: req.need, role: "family" });
      sendSimulatedEmail(outcome === "refused" ? "contract_refused" : "contract_expired", undefined, { need: req.need, role: "companion" });
    }
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id
          ? {
              ...r,
              status: "searching" as const,
              student: undefined,
              acceptedAt: undefined,
              arrivalAt: undefined,
              travelMinutes: undefined,
              familyNotifiedAt: undefined,
              contractId: undefined,
              contractAnswerDeadline: undefined,
              contractEndedNotice: outcome,
              preferredCompanionId: undefined, // le compagnon qui n'a pas donné suite n'est pas re-sollicité
              autoSearch: true,
              declinedBy: [...(r.declinedBy ?? []), companionId],
            }
          : r,
      ),
    };
    emit();
  },
  // Reconcile the committed database withdrawal with the session's memory missions.
  withdrawContractRequest: (contractId: string) => {
    state = { ...state, requests: state.requests.map(r => r.contractId === contractId ? {
      ...r, status: "cancelled" as const, cancelledBy: "family" as const,
      cancelReason: "Retiré par le particulier", paid: false, deferredCharge: false,
      scheduledChargeAt: undefined, refunded: true, refundAmount: 0,
    } : r) };
    emit();
  },
  markRefusedNoticeSeen: (id: string, companionId: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id
          ? { ...r, refusedNotices: r.refusedNotices?.map((n) => (n.companionId === companionId ? { ...n, seen: true } : n)) }
          : r,
      ),
    };
    emit();
  },
  // Annulation automatique (aucun frais : la mission n'était pas confirmée).
  autoCancelRequest: (id: string, code: "no_response" | "out_of_hours") => {
    const req = findReq(id);
    if (!req || req.status === "cancelled") return;
    const cancelReason =
      code === "no_response"
        ? "Délai de réponse de 5 minutes dépassé."
        : "L'heure de fin de la mission dépasserait 21 h 00, heure limite autorisée par Solélia Accompagnement.";
    sendSimulatedEmail("mission_auto_cancelled", undefined, { role: "family", need: req.need, reason: cancelReason });
    if (req.student) sendSimulatedEmail("mission_auto_cancelled", undefined, { role: "companion", need: req.need, reason: cancelReason, companionName: req.student.firstName });
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, status: "cancelled" as const, cancelledBy: "system" as const, cancelCode: code, cancelReason } : r,
      ),
    };
    emit();
  },
  // Supprime silencieusement une demande (remplacée par une version modifiée).
  discardRequest: (id: string) => {
    const cur = findReq(id);
    if (cur && (missionStartedFor(cur) || (cur.status === "cancelled" && cur.paid))) return;
    state = { ...state, requests: state.requests.filter((r) => r.id !== id) };
    emit();
  },
  // Panneau de test : remplace les demandes fictives (id préfixé "sim-").
  setSimulatedRequests: (reqs: Request[]) => {
    state = {
      ...state,
      requests: [...reqs, ...state.requests.filter((r) => !r.id.startsWith("sim-"))],
    };
    emit();
  },
  // Mode test Compagnon : missions fictives (id préfixé "demo-").
  addDemoRequests: (reqs: Request[]) => {
    state = { ...state, requests: [...reqs, ...state.requests.filter((r) => !r.demo)] };
    emit();
  },
  removeDemoRequests: () => {
    state = { ...state, requests: state.requests.filter((r) => !r.demo) };
    emit();
  },
  acknowledgeRequest: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => (r.id === id ? { ...r, acknowledged: true } : r)),
    };
    emit();
  },
  giveThumb: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => {
        if (r.id !== id || r.thumbsGiven) return r;
        if (r.student) {
          const c = COMPANIONS.find((x) => x.id === r.student!.id);
          if (c) c.thumbs += 1;
        }
        return { ...r, thumbsGiven: true };
      }),
    };
    emit();
  },

  // La famille annule sa demande. Remboursement uniquement si > 24h avant le RDV.
  cancelRequest: (id: string, refunded: boolean, reason: string) => {
    const cur = findReq(id);
    if (cur && (cur.status === "cancelled" || missionStartedFor(cur))) return;
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id
          ? { ...r, status: "cancelled" as const, cancelledBy: "family" as const, refunded, cancelReason: reason }
          : r,
      ),
    };
    emit();
  },
  // Le compagnon se désiste avec un motif transmis à la famille.
  releaseRequestWithReason: (id: string, companionName: string, reason: string) => {
    const cur = findReq(id);
    if (cur && missionStartedFor(cur)) return;
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id
          ? { ...r, status: "searching" as const, student: undefined, acceptedAt: undefined, arrivalAt: undefined, travelMinutes: undefined, familyNotifiedAt: undefined, companionCancelNotice: { companionName, reason } }
          : r,
      ),
    };
    emit();
  },
  updateCompanionUnavailability: (companionId: string, slots: UnavailabilitySlot[]) => {
    const c = COMPANIONS.find((x) => x.id === companionId);
    if (c) c.unavailabilitySlots = slots;
    emit();
  },
  recordMissedAppointment: (companionId: string) => {
    const c = COMPANIONS.find((x) => x.id === companionId);
    if (c) c.missedCount += 1;
    emit();
  },
  // Le compagnon se désiste : la mission repart en recherche d'un autre compagnon.
  releaseRequest: (id: string) => {
    const cur = findReq(id);
    if (cur && missionStartedFor(cur)) return;
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, status: "searching" as const, student: undefined, acceptedAt: undefined, arrivalAt: undefined, travelMinutes: undefined, familyNotifiedAt: undefined } : r,
      ),
    };
    emit();
  },
  // Panneau de test uniquement : décale l'horaire sans les gardes de verrouillage.
  shiftMissionTimeForTest: (id: string, patch: Partial<Pick<Request, "scheduledAt" | "acceptedAt" | "arrivalAt">>) => {
    state = { ...state, requests: state.requests.map((r) => (r.id === id ? { ...r, ...patch } : r)) };
    emit();
  },
  // Signalement d'incident : simple trace, ne clôture ni ne modifie la mission.
  addIncident: (id: string, incident: { by: "family" | "companion"; reason: string; detail?: string; createdAt: number }) => {
    state = {
      ...state,
      requests: state.requests.map((r) => (r.id === id ? { ...r, incidents: [...(r.incidents ?? []), incident] } : r)),
    };
    emit();
  },
  validateByFamily: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => {
        if (r.id !== id || isClosed(r) || r.familyValidatedAt) return r;
        const next: Request = { ...r, familyValidatedAt: Date.now(), completion: "pending" };
        return next.companionValidatedAt ? finalizeCompletion(next, "validated") : next;
      }),
    };
    emit();
  },
  validateByCompanion: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => {
        if (r.id !== id || isClosed(r) || r.companionValidatedAt) return r;
        const next: Request = { ...r, companionValidatedAt: Date.now(), completion: "pending" };
        return next.familyValidatedAt ? finalizeCompletion(next, "validated") : next;
      }),
    };
    emit();
  },
  reportProblem: (id: string, by: "family" | "companion", reason: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id && !isClosed(r)
          ? { ...r, completion: "problem" as const, hoursToDeclare: 0, problemReport: { by, reason, createdAt: Date.now() } }
          : r,
      ),
    };
    emit();
  },
  autoValidate: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id && !isClosed(r) && r.status === "accepted" ? finalizeCompletion(r, "auto_validated") : r,
      ),
    };
    emit();
  },
  markReminderSent: (id: string, key: "preEnd" | "end" | "h24" | "auto") => {
    state = {
      ...state,
      requests: state.requests.map((r) =>
        r.id === id ? { ...r, remindersSent: { ...r.remindersSent, [key]: Date.now() } } : r,
      ),
    };
    emit();
  },
  markDeclared: (id: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => (r.id === id ? { ...r, declaredAt: Date.now() } : r)),
    };
    emit();
  },
  setSoleliaNote: (id: string, note: string) => {
    state = {
      ...state,
      requests: state.requests.map((r) => (r.id === id ? { ...r, soleliaNote: note } : r)),
    };
    emit();
  },
  clearCurrent: () => {
    state = { ...state, currentRequestId: null };
    emit();
  },
};

export function useStore<T>(selector: (s: typeof state) => T): T {
  const cache = useRef<{ value: T; has: boolean }>({ value: undefined as unknown as T, has: false });
  const getSnapshot = () => {
    const next = selector(store.getState());
    const prev = cache.current;
    if (prev.has) {
      if (Object.is(prev.value, next)) return prev.value;
      if (
        Array.isArray(prev.value) &&
        Array.isArray(next) &&
        (prev.value as unknown[]).length === (next as unknown[]).length &&
        (prev.value as unknown[]).every((v, i) => v === (next as unknown[])[i])
      ) {
        return prev.value;
      }
    }
    cache.current = { value: next, has: true };
    return next;
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export const randomStudent = () => {
  const visible = seedStudents.filter((c) => isCompanionVisible(c.id));
  return visible[Math.floor(Math.random() * visible.length)];
};
