import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { CompanionRestrictionNotice } from "@/components/CompanionRestrictionPanel";
import { isCompanionVisible, useCompanionRestrictions, useVisibleCompanions } from "@/lib/companionRestrictions";
import { AccountMenu } from "@/components/AccountMenu";
import { useServerFn } from "@tanstack/react-start";
import { requestLateRefund, getRefundState } from "@/lib/refunds.functions";
import { ShieldCheck } from "lucide-react";
import { z } from "zod";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useAccess, useSession } from "@/lib/auth";
import { signLegalDocuments } from "@/lib/signatureProof.functions";
import { LegalSignatureBlock, allRequiredChecked, signatureStatusKey, useSignatureStatus } from "@/components/LegalSignatureBlock";
import type { LegalDocumentType } from "@/lib/legalDocuments";
import { AuthCard } from "@/components/AuthCard";
import { store, useStore, randomStudent, COMPANIONS, experienceBadge, FAMILY_RESPONSE_DELAY_MS, type NeedType, type Request, type Companion } from "@/lib/store";
import { CguPanel } from "@/components/Cgu";
import { CesuRecurrenceModal } from "@/components/CesuRecurrence";
import { ContractFlow, ContractShortNoticeInfo } from "@/components/ContractFlow";
import { ContractCompanionView } from "@/components/ContractCompanionView";
import { useContractStatus, useMyContractLinks } from "@/lib/contractDraft";
import { expireOverdueContracts, simulateCompanionAnswer } from "@/lib/contract.functions";
import { sendSimulatedEmail } from "@/lib/simulatedEmails";
import { meetsContractNotice } from "@/lib/contractTerms";
import { format, startOfWeek, subWeeks } from "date-fns";
import { fr } from "date-fns/locale";
import { checkContractRequirement, type ContractCheckResult } from "@/lib/contractCompliance";
import { minHourlyNetFor, levelFor } from "@/lib/contractEmploi";
import { getPairState, type PairState } from "@/lib/contractEligibility";
import { useContractsInForce, getInForceRefs, setSimulatedInForce, useSimulatedInForce } from "@/lib/contractsInForce";
import { useAppSetting } from "@/lib/appSettings";
import { companionFullLabel, matchesCompanionSearch } from "@/lib/companionLabel";
import { Switch } from "@/components/ui/switch";
import {
  ExperienceBadgeChip,
  ExperienceBadgeScale,
  ThumbsCount,
} from "@/components/CompanionBadges";
import { CompanionProfilePanel } from "@/components/CompanionProfilePanel";
import { YesNoChoice } from "@/components/TaxCesuFields";
import { AccountInfoPanel } from "@/components/AccountInfoPanel";
import { ClientDocumentsPanel } from "@/components/ClientDocumentsPanel";
import { useClientDossier } from "@/lib/clientDossier";
import { missingCompanionItems } from "@/lib/companionDossier";
import { BirthFields, EMPTY_BIRTH, isBirthComplete, type BirthValue } from "@/components/BirthFields";
import { IdentityNames } from "@/components/IdentityNames";
import { contractIdentityKey } from "@/lib/contractIdentity";
import { CompanionAvailabilityPanel } from "@/components/CompanionAvailabilityPanel";
import { ReservationSummaryPanel } from "@/components/ReservationSummaryPanel";
import { AudienceMedallion } from "@/components/AudienceIllustrations";
import { Button } from "@/components/ui/button";
import { ChevronDown, X } from "lucide-react";
import { useCompanionSettings, ALL_NEEDS } from "@/lib/companionSettings";
import soleliaLogoAsset from "@/assets/solelia-logo.png.asset.json";
import bandeauCompagnonAsset from "@/assets/bandeau_compagnon-2.png.asset.json";
import accueilFamilleAsset from "@/assets/accueil-famille.png.asset.json";
import unBesoinAsset from "@/assets/un-besoin-ordi-3.png.asset.json";
import { AccountStatusBanner } from "@/components/AccountStatusBanner";
import { requestDurationMin, getMissionStart, formatMissionRange, isMissionStarted } from "@/lib/missionClosure";
import { MissionClosureBlock } from "@/components/MissionClosureBlock";
import { checkArrival, simulatedArrival, formatArrivalTime, type Arrival } from "@/lib/arrival";
import { MISSION_START_LIMIT_MIN, MISSION_END_LIMIT_MIN } from "@/lib/missionHours";
import { ArrivalFields, useArrivalInput } from "@/components/ArrivalFields";
import { cachedRestConflict, cachedInForceContract, contractRestConflict, restConflictMessage, setCalendarContracts } from "@/lib/contractCalendar";
import { myContractsOptions } from "@/lib/myContracts";
import { ContractWithdrawalActions } from "@/components/ContractWithdrawalActions";
import { takePendingWithdrawalEdit } from "@/lib/contractWithdrawal";


export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { respond?: string; responseAt?: number } => ({
    respond: typeof search.respond === "string" ? search.respond : undefined,
    responseAt: typeof search.responseAt === "number" ? search.responseAt : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Solélia Accompagnement — Présence à domicile" },
      { name: "description", content: "Mise en relation entre familles et compagnons de confiance pour du présence et de l'accompagnement à domicile." },
      { property: "og:title", content: "Solélia Accompagnement" },
      { property: "og:description", content: "Présence et accompagnement à domicile. Un besoin = un compagnon à proximité." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: App,
});

type Mode = "family" | "student";

function App() {
  const { respond, responseAt } = Route.useSearch();
  const [mode, setMode] = useState<Mode>("family");
  const navigate = useNavigate();
  const { session } = useSession();
  const access = useAccess(session?.user.id);
  const myApp = useMyApplication(session?.user.id);
  const autoTabDone = useRef(false);

  // Le Mandataire est redirigé vers son tableau de bord dédié
  useEffect(() => {
    if (access.data?.isMandataire && access.data.strongAuth) navigate({ to: "/mandataire" });
  }, [access.data, navigate]);

  // Compte Compagnon : ouverture automatique de l'onglet Compagnon (une fois par chargement)
  useEffect(() => {
    if (autoTabDone.current || !session || !access.isSuccess || !myApp.isSuccess) return;
    autoTabDone.current = true;
    if (!access.data.isMandataire && myApp.data && respond !== store.getState().currentRequestId) setMode("student");
  }, [session, access.isSuccess, access.data, myApp.isSuccess, myApp.data, respond]);

  useEffect(() => {
    if (respond === store.getState().currentRequestId) setMode("family");
  }, [respond, responseAt]);

  return (
    <div className="min-h-screen bg-background flex justify-center">
      <div className="w-full max-w-[440px] min-h-screen flex flex-col bg-background shadow-xl">
        <Header mode={mode} setMode={setMode} session={session} />
        <main className="flex-1 flex flex-col">
          {mode === "family" ? <FamilyFlow /> : <StudentFlow />}
        </main>
        <footer className="px-5 py-4 border-t border-border flex items-center justify-between text-xs text-muted-foreground">
          <span>© Solélia</span>
          <a href="mailto:solelia.accompagnement@gmail.com" className="underline hover:text-foreground">Nous contacter</a>
          <Link to="/pro" className="underline hover:text-foreground">Espace Pro</Link>
        </footer>
      </div>
    </div>
  );
}

function Header({ mode, setMode, session }: { mode: Mode; setMode: (m: Mode) => void; session: Session | null }) {
  const qc = useQueryClient();
  const tabs: { v: Mode; label: string }[] = [
    { v: "family", label: "👴👵 👨👩 Famille" },
    { v: "student", label: "🤝 Compagnon" },
  ];
  return (
    <header className="px-5 pt-6 pb-4 border-b border-border">
      <div className="flex items-center gap-2 mb-4">
        <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full" aria-hidden="true">
          <img
            src={soleliaLogoAsset.url}
            alt=""
            className="h-full w-full scale-125 object-cover"
          />
        </span>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-black leading-none">Solélia Accompagnement</h1>
          <p className="text-xs text-muted-foreground mt-0.5">Présence et accompagnement à domicile</p>
        </div>
        {session ? (
          <button
            onClick={async () => {
              await qc.cancelQueries();
              qc.clear();
              await supabase.auth.signOut();
            }}
            className="text-xs font-bold text-primary underline shrink-0"
            title={session.user.email ?? undefined}
          >
            Déconnexion
          </button>
        ) : (
          <Link to="/auth" className="text-xs font-bold text-primary underline shrink-0">
            Se connecter
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 rounded-2xl bg-muted p-1 gap-1">
        {tabs.map((t) => (
          <button
            key={t.v}
            onClick={() => setMode(t.v)}
            className={`py-2.5 rounded-xl text-sm font-semibold transition-all ${
              mode === t.v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </header>
  );
}

function NeedLabel({ need }: { need: NeedType }) {
  const paren = need.match(/^(.*?)\s*\((.*)\)$/);
  if (paren) {
    return (
      <div className="text-base font-semibold leading-tight">
        <div>{paren[1]}</div>
        <div className="text-xs font-medium text-muted-foreground">{paren[2]}</div>
      </div>
    );
  }
  return <div className="text-base font-semibold leading-tight">{need}</div>;
}

function ServiceLimitsNotice({ className = "", extra, hideBase = false, children }: { className?: string; extra?: string; hideBase?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`mt-3 rounded-2xl border-2 border-warning/40 bg-warning/10 p-3 text-xs leading-relaxed ${className}`}>
      <p className="font-bold mb-1">⚠️ Services non autorisés</p>
      {!hideBase && (
        <p>
          Les compagnons ne peuvent réaliser aucun service relevant d'une compétence médicale ou paramédicale
          (soins, injections, médicaments administrés, toilette, transferts), d'un apprentissage ou d'un enseignement
          certifiant (conduite, cours diplômants), d'une profession réglementée (juridique, comptable, financière,
          travaux du bâtiment, électricité, gaz), ni aucune activité illégale, dangereuse ou discriminatoire
          (transport de substances interdites, manipulation d'argent liquide, garde d'enfant de moins de 3 ans,
          port de charges lourdes, intervention sur animaux malades).
        </p>
      )}
      {extra && <p className={hideBase ? "" : "mt-2 font-semibold"}>{extra}</p>}
      {children}
    </div>
  );
}


function formatSchedule(ts: number) {
  return new Date(ts).toLocaleString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Modèle mandataire : seul montant réglé sur la plateforme */
const SERVICE_FEE = 6; // frais de service mandataire Solélia (forfait fixe)
// Le minimum net horaire dépend du service choisi (niveau IDCC 3239) : voir src/lib/contractEmploi.ts.
function isValidHourlyNet(value: unknown, need: string): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= minHourlyNetFor(need);
}

function hourlyNetError(value: number, need: string) {
  if (!Number.isFinite(value) || value <= 0) return "Indiquez le salaire horaire net.";
  return `Pour ce service (${levelFor(need)} de la convention collective), le salaire horaire net ne peut pas être inférieur à ${formatPrice(minHourlyNetFor(need))} € net de l'heure (congés payés inclus).`;
}

const bookingAddressSchema = z.object({
  street: z.string().trim().regex(/^\d+[\s\S]+$/).max(150),
  postalCode: z.string().trim().regex(/^\d{5}$/),
  city: z.string().trim().min(1).max(100),
});

function splitBookingAddress(address: string) {
  const match = address.match(/^(.+),\s*(\d{5})\s+(.+)$/);
  return match
    ? { street: match[1].trim(), postalCode: match[2], city: match[3].trim() }
    : { street: address, postalCode: "", city: "" };
}

// Estimation indicative du coût employeur, avant/après crédit d'impôt de 50 %.
function estimateMissionCost(salaireNetHoraire: number, durationHours: number, sapActive: boolean = sapDeclarationActive) {
  const brut1h = salaireNetHoraire / 0.78; // même rapport que grossHourlyFromNet (src/lib/salary.ts)
  const charges1h = brut1h * 0.45 - 2.0 + brut1h * 0.22;
  const cout1h = salaireNetHoraire + charges1h;
  const salaireEtCotisations = cout1h * durationHours;
  const avant = salaireEtCotisations + SERVICE_FEE;
  const apres = sapActive ? avant / 2 : salaireEtCotisations / 2 + SERVICE_FEE;
  return {
    salaireEtCotisations: Math.round(salaireEtCotisations * 100) / 100,
    avant: Math.round(avant * 100) / 100,
    apres: Math.round(apres * 100) / 100,
  };
}

/**
 * Prise de RDV (mission à plus de 24 h) : la carte est enregistrée (SetupIntent),
 * aucun débit n'a lieu le jour de la réservation. Le débit des frais de service
 * est programmé 24 h avant la mission (tâche planifiée : prompt séparé).
 */
const DEFERRED_CHARGE_WINDOW_MS = 24 * 60 * 60 * 1000;

function isDeferredCharge(scheduledAt?: number | null) {
  return !!scheduledAt && scheduledAt - Date.now() > DEFERRED_CHARGE_WINDOW_MS;
}

/**
 * Enregistre la carte pour un débit différé. Tant que Stripe n'est pas branché,
 * les identifiants SetupIntent / PaymentMethod sont simulés : la structure de la
 * ligne est déjà celle attendue par le futur webhook.
 */
async function recordDeferredCharge(missionId: string, chargeAt: number, companionRef: string, missionAt: number | null) {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  await supabase.from("mission_payments").upsert(
    {
      mission_id: missionId,
      client_id: userId,
      companion_ref: companionRef,
      stripe_setup_intent_id: `seti_sim_${missionId}`,
      stripe_payment_method_id: `pm_sim_${missionId}`,
      amount_cents: Math.round(SERVICE_FEE * 100),
      scheduled_charge_at: new Date(chargeAt).toISOString(),
      mission_at: missionAt ? new Date(missionAt).toISOString() : null,
      status: "en_attente_debit",
    },
    { onConflict: "mission_id" },
  );
}

/**
 * RDV à moins de 24 h : les 6 € sont réglés tout de suite (simulé). La ligne est
 * enregistrée en « debit_reussi » pour permettre un éventuel remboursement.
 */
async function recordImmediateCharge(missionId: string, missionAt: number, companionRef: string) {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) return;
  const nowIso = new Date().toISOString();
  await supabase.from("mission_payments").upsert(
    {
      mission_id: missionId,
      client_id: userId,
      companion_ref: companionRef,
      stripe_payment_method_id: `pm_sim_${missionId}`,
      amount_cents: Math.round(SERVICE_FEE * 100),
      mission_at: new Date(missionAt).toISOString(),
      status: "debit_reussi",
      charged_at: nowIso,
    },
    { onConflict: "mission_id" },
  );
}

/**
 * Annulation d'une mission « Prise de RDV » avant tout débit : la ligne passe en
 * `annulee_avant_debit` et n'est plus sélectionnée par la tâche horaire.
 * Si le débit a déjà réussi (ou échoué définitivement), rien n'est modifié ici :
 * le remboursement suit le parcours existant selon le délai avant la mission.
 */
async function cancelDeferredChargeIfPending(missionId: string) {
  await supabase
    .from("mission_payments")
    .update({ status: "annulee_avant_debit", scheduled_charge_at: null, next_retry_at: null })
    .eq("mission_id", missionId)
    .eq("status", "en_attente_debit");
}

/**
 * Statut du débit différé côté Client : tant que la tâche horaire n'a pas
 * traité la ligne, le paiement reste « prévu 24 h avant la mission ».
 */
function DeferredPaymentStatus({
  missionId,
  scheduledChargeAt,
}: {
  missionId: string;
  scheduledChargeAt: number | null;
}) {
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const { data } = await supabase
        .from("mission_payments")
        .select("status")
        .eq("mission_id", missionId)
        .maybeSingle();
      if (!alive) return;
      setStatus(data?.status ?? null);
      // Échec définitif : la mission est annulée automatiquement.
      if (data?.status === "annulee_echec_paiement") {
        const current = store.getState().requests.find((r) => r.id === missionId);
        if (current && current.status !== "cancelled") {
          store.cancelRequest(missionId, false, "Paiement des frais de service impossible");
        }
      }
    };
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [missionId]);

  if (status === "annulee_echec_paiement") {
    return (
      <div className="w-full bg-destructive/10 border-2 border-destructive rounded-2xl p-4">
        <p className="text-lg font-bold text-destructive">
          🚫 Mission annulée — le paiement des frais de service n'a pas pu être effectué après plusieurs
          tentatives.
        </p>
      </div>
    );
  }

  if (status === "debit_echoue") {
    return (
      <div className="w-full bg-destructive/10 border-2 border-destructive rounded-2xl p-4">
        <p className="text-lg font-bold text-destructive">
          ⚠️ Le paiement n'a pas pu être effectué — merci de mettre à jour votre moyen de paiement
        </p>
        <p className="text-sm text-muted-foreground mt-1">
          Les {formatPrice(SERVICE_FEE)} € de frais de service n'ont pas pu être prélevés. Une nouvelle
          tentative aura lieu automatiquement dans quelques heures.
        </p>
      </div>
    );
  }

  if (status === "debit_reussi") {
    return (
      <div className="w-full bg-success/10 border-2 border-success rounded-2xl p-4">
        <p className="text-lg font-bold text-success">✅ Mission confirmée — paiement effectué</p>
        <p className="text-sm text-muted-foreground mt-1">
          Les {formatPrice(SERVICE_FEE)} € de frais de service ont été prélevés.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full bg-success/10 border-2 border-success rounded-2xl p-4">
      <p className="text-lg font-bold text-success">
        ✅ Réservation confirmée — paiement de {formatPrice(SERVICE_FEE)} € prévu 24 h avant la mission
      </p>
      <p className="text-sm text-muted-foreground mt-1">
        Votre carte est enregistrée, aucun débit n'a encore eu lieu
        {scheduledChargeAt ? ` — prélèvement prévu le ${formatSchedule(scheduledChargeAt)}` : ""}.
      </p>
    </div>
  );
}

/**
 * Anticipation du statut SAP : à passer à `true` manuellement une fois le
 * numéro de déclaration SAP obtenu. Tant que false, aucun crédit d'impôt
 * n'est calculé ni affiché sur les frais de service.
 */
const sapDeclarationActive = false;
const SAP_DECLARATION_NUMBER = "SAP-EN-COURS"; // numéro de déclaration SAP (à renseigner)

function formatPrice(n: number) {
  return n.toFixed(2).replace(".", ",");
}

/* ---------------- FAMILY ACCOUNT (SAP) ---------------- */

type Order = {
  id: string;
  date: number;
  need: NeedType;
  address: string;
  hours: number;
  serviceFee: number; // frais de service réglés sur la plateforme
  salaireNetHoraire: number; // salaire net horaire retenu par le client
  cesuActive: boolean; // statut CESU+ du compagnon au moment de la réservation
  studentName?: string;
};

type FamilyAccount = {
  email: string;
  fullName: string;
  createdAt: number;
  orders: Order[];
};

// Ancien compte local (avant authentification réelle) — conservé uniquement
// pour la migration douce vers le profil Supabase.
const FAMILY_ACCOUNT_KEY = "sos-family-account";
// Historique local des missions (prototype) — conservé par navigateur.
const FAMILY_ORDERS_KEY = "sos-family-orders";

function loadLegacyFamilyAccount(): FamilyAccount | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(FAMILY_ACCOUNT_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return null;
}

function loadFamilyOrders(): Order[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(FAMILY_ORDERS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}
function saveFamilyOrders(orders: Order[]) {
  try {
    localStorage.setItem(FAMILY_ORDERS_KEY, JSON.stringify(orders));
    window.dispatchEvent(new Event("sos-family-account-changed"));
  } catch {}
}
function useFamilyOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => {
    setOrders(loadFamilyOrders());
    const refresh = () => setOrders(loadFamilyOrders());
    window.addEventListener("storage", refresh);
    window.addEventListener("sos-family-account-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("sos-family-account-changed", refresh);
    };
  }, []);
  return orders;
}
function addOrderToAccount(order: Order) {
  saveFamilyOrders([order, ...loadFamilyOrders()]);
}

/**
 * Migration douce : pré-remplit le profil Supabase à partir de l'ancien compte
 * local si ses champs sont encore vides, conserve l'historique des missions,
 * puis supprime l'ancienne clé pour n'avoir qu'une seule source de vérité.
 */
async function migrateLegacyFamilyAccount(userId: string) {
  const legacy = loadLegacyFamilyAccount();
  if (!legacy) return;
  try {
    // Conserve l'historique des missions sous la nouvelle clé.
    const existing = loadFamilyOrders();
    const known = new Set(existing.map((o) => o.id));
    saveFamilyOrders([...legacy.orders.filter((o) => !known.has(o.id)), ...existing]);

    const parts = legacy.fullName.trim().split(/\s+/);
    const firstName = parts[0] ?? "";
    const lastName = parts.slice(1).join(" ");
    const { data: profile } = await supabase
      .from("profiles")
      .select("first_name,last_name,email")
      .eq("id", userId)
      .maybeSingle();
    const update: Database["public"]["Tables"]["profiles"]["Update"] = {};
    if (profile && !profile.first_name && firstName) update.first_name = firstName;
    if (profile && !profile.last_name && lastName) update.last_name = lastName;
    if (profile && !profile.email && legacy.email) update.email = legacy.email;
    if (Object.keys(update).length > 0) {
      await supabase.from("profiles").update(update).eq("id", userId);
    }
  } finally {
    try {
      localStorage.removeItem(FAMILY_ACCOUNT_KEY);
    } catch {}
  }
}

function ServiceFeeHint({ className = "" }: { className?: string }) {
  return (
    <div className={`text-xs text-muted-foreground ${className}`}>
      💚 Vous réglez uniquement <b className="text-success">{formatPrice(SERVICE_FEE)} €</b> de frais de service sur
      Solélia. Le salaire du compagnon est fixé et réglé séparément.
    </div>
  );
}

function MandatairePanel() {
  const [open, setOpen] = useState(false);
  return (
    <div className="w-full bg-success/10 border-2 border-success/40 rounded-2xl p-4 text-left">
      <p className="text-sm font-bold text-success text-center">
        💳 Solélia, votre mandataire
      </p>
      <p className="text-xs text-muted-foreground mt-2 text-center">
        Frais de service uniques, salaire librement fixé — Solélia s'occupe de vos démarches URSSAF.
      </p>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="mx-auto mt-2 block text-xs font-semibold text-success underline underline-offset-2"
      >
        {open ? "Masquer le détail ▴" : "Voir le détail ▾"}
      </button>
      {open && (
        <ul className="text-xs text-muted-foreground mt-2 space-y-1 list-disc pl-4">
          <li>
            <b className="text-foreground">Frais de service uniques</b> : {formatPrice(SERVICE_FEE)} € par mission,
            quels que soient la durée et le compagnon choisi.
          </li>
          <li>
            <b className="text-foreground">Crédit d'impôt de 50 %</b> : les sommes versées ouvrent droit à un crédit
            d'impôt de 50 %, dans la limite d'un plafond global de 12 000 €/an par foyer fiscal (majorable selon votre
            situation). Certains services ont un plafond spécifique inférieur, précisé lors de la sélection du service.
          </li>
          <li>
            <b className="text-foreground">Vous êtes particulier employeur</b> : vous fixez librement le salaire net
            de votre compagnon, au minimum de la convention collective (IDCC 3239) pour le service choisi, congés
            payés inclus.
          </li>
          <li>
            <b className="text-foreground">Contrat de travail</b> : obligatoire dès 3h/semaine avec le même compagnon,
            ou au-delà de 4 semaines consécutives (art. L1271-5 du Code du travail). Solélia vous accompagne pour le
            générer.
          </li>
          <li>
            <b className="text-foreground">Zéro démarche</b> : Solélia transmet les déclarations à l'URSSAF. Votre
            attestation fiscale officielle est délivrée par l'URSSAF.
          </li>
        </ul>
      )}
    </div>
  );
}

/* ---------------- FAMILY ---------------- */

// Solélia ne propose pas de missions de nuit : fin de mission au plus tard à 21h00,
// début au plus tôt à 6h00. Shared par FamilyFlow (blocage au clic) et FamilyForm.
// Libellés générés depuis les constantes pour ne jamais diverger.
const fmtLimit = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
const MISSION_START_LABEL = fmtLimit(MISSION_START_LIMIT_MIN);
const MISSION_END_LABEL = fmtLimit(MISSION_END_LIMIT_MIN);
// 19h00 (2 h avant la limite de fin) — tient compte du délai de réponse (jusqu'à 20 min) et d'arrivée (~10 min)
// du compagnon avant le début réel de la mission.
const MISSION_BUTTON_CUTOFF_MIN = 19 * 60;
const MISSION_BUTTON_CUTOFF_LABEL = fmtLimit(MISSION_BUTTON_CUTOFF_MIN);

function FamilyFlow() {
  const { respond, responseAt } = Route.useSearch();
  const [step, setStep] = useState<"home" | "form" | "wait" | "account" | "reserved">("home");
  const allRequests = useStore((s) => s.requests);
  const reserved = useMemo(
    () =>
      allRequests
        .filter(isReservedFamilyMission)
        .sort((a, b) => (a.scheduledAt ?? -Infinity) - (b.scheduledAt ?? -Infinity)),
    [allRequests],
  );
  const reservedEntry = { count: reserved.length, onOpen: () => setStep("reserved") };
  const [audiencesOpen, setAudiencesOpen] = useState(false);
  const [requestMode, setRequestMode] = useState<"asap" | "scheduled">("asap");
  const [nightClosed, setNightClosed] = useState<false | "evening" | "night">(false);
  const [simulateNoAnswer, setSimulateNoAnswer] = useState(false);
  const [editRequest, setEditRequest] = useState<Request | null>(null);
  const currentId = useStore((s) => s.currentRequestId);
  const current = useStore((s) => s.requests.find((r) => r.id === s.currentRequestId));
  const visibleCompanions = useVisibleCompanions(COMPANIONS);
  const { session, loading: sessionLoading } = useSession();
  const sessionFirstName =
    (session?.user.user_metadata?.first_name as string | undefined)?.trim() || "";
  // Dossier Particulier obligatoire : lu après la création du profil (bootstrap)
  const access = useAccess(session?.user.id);
  const dossier = useClientDossier(session?.user.id, access.isSuccess && !access.data?.isMandataire);
  // Contrôle serveur : version en vigueur de chaque document signée, sinon retour à l'écran de signature.
  const signatures = useSignatureStatus(session?.user.id, "client", access.isSuccess && !access.data?.isMandataire);

  useEffect(() => {
    if (respond && respond === currentId) { setEditRequest(null); setStep("wait"); }
  }, [respond, responseAt, currentId]);

  const [editPick, setEditPick] = useState(false);
  useEffect(() => {
    const pending = takePendingWithdrawalEdit();
    if (pending) { setEditRequest(pending); setEditPick(false); setStep("form"); }
  }, []);
  const contractFlowSetting = useAppSetting("contract_flow_enabled", false).data === true;
  const flowInForce = useContractsInForce(session?.user.id).data;
  const contractRef = useRef({ enabled: contractFlowSetting, inForce: flowInForce });
  contractRef.current = { enabled: contractFlowSetting, inForce: flowInForce };

  // Simulation « premier répondant » : un compagnon disponible accepte la mission.
  useEffect(() => {
    if (step !== "wait" || !currentId || current?.status !== "searching") return;
    if (current?.contractChoiceRequired) return;
    if (simulateNoAnswer) return;
    // Mission sous contrat : aucune acceptation automatique, seul le compagnon répond.
    if (current?.contractId) return;
    const preferredId = current?.preferredCompanionId;
    const delay = preferredId ? 6000 : current?.scheduledAt ? 5000 : 3500;
    const t = setTimeout(() => {
      if (preferredId) {
        const companion = visibleCompanions.find((c) => c.id === preferredId);
        if (!companion) return;
        const arrival = current?.scheduledAt ? undefined : simulatedArrival(companion.distanceKm, current?.durationHours ?? 1);
        if (!current?.scheduledAt && !arrival) return;
        store.acceptRequestBy(currentId, preferredId, arrival);
      }
      else {
        // Exclut les compagnons déjà écartés pour éviter de rouvrir la même alerte.
        const target = current?.scheduledAt ?? Date.now();
        const durationMin = current?.durationHours ? current.durationHours * 60 : DEFAULT_DURATION_MIN;
        const candidates = visibleCompanions.filter(
          (c) =>
            !(current?.declinedBy ?? []).includes(c.id) &&
            (current?.scheduledAt || !!simulatedArrival(c.distanceKm, current?.durationHours ?? 1)) &&
            isCompanionAvailableFor(c, target, durationMin),
        );
        // Aucun compagnon libre sur ce créneau : on laisse la demande en recherche.
        if (candidates.length === 0) return;
        // Parcours contrat actif : seuls les binômes « free » peuvent être attribués automatiquement.
        const { enabled, inForce } = contractRef.current;
        const history = store.getState().requests.filter((r) => r.id !== currentId);
        const pool = enabled
          ? candidates.filter(
              (c) =>
                getPairState({
                  companionId: c.id,
                  bookingTs: target,
                  durationHours: current?.durationHours ?? 1,
                  requests: history,
                  inForceRefs: getInForceRefs(inForce),
                }) === "free",
            )
          : candidates;
        if (pool.length === 0) {
          store.updateRequest(currentId, { contractChoiceRequired: true });
          return;
        }
        const chosen = pool[Math.floor(Math.random() * pool.length)];
        const arrival = current?.scheduledAt ? undefined : simulatedArrival(chosen.distanceKm, current?.durationHours ?? 1);
        if (!current?.scheduledAt && !arrival) return;
        store.acceptRequestBy(currentId, chosen.id, arrival);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [step, current?.status, current?.preferredCompanionId, current?.scheduledAt, current?.durationHours, current?.contractChoiceRequired, currentId, simulateNoAnswer, visibleCompanions]);


  if (session && access.isSuccess && !access.data.isMandataire && dossier.data && !dossier.data.isCompanion && (!dossier.data.complete || (signatures.data?.missing.length ?? 0) > 0))
    return <FinalizeDossierScreen items={dossier.data.items} signaturesMissing={(signatures.data?.missing.length ?? 0) > 0} userId={session.user.id} />;

  if (step === "account") return <FamilyAccountScreen onBack={() => setStep("home")} />;

  if (step === "reserved")
    return (
      <FamilyReservedMissions
        missions={reserved}
        awaiting={allRequests.filter(r => !r.demo && r.status === "searching" && !!r.contractId && r.contractAnswerDeadline != null)}
        onModify={(r) => { setEditRequest(r); setEditPick(false); setStep("form"); }}
        onBack={() => setStep("home")}
        menu={<AccountMenu reserved={reservedEntry} />}
      />
    );

  if (step === "home")
    return (
      <div className="flex-1 flex flex-col justify-center items-center px-6 py-8 gap-5">
        <div className="w-full flex items-center justify-between">
          <AccountMenu reserved={reservedEntry} />
          <button
            onClick={() => setStep("account")}
            className="text-sm font-semibold text-primary underline"
          >
            {session ? `👤 ${sessionFirstName || "Mon compte"}` : "👤 Mon compte"}
          </button>
        </div>
        <AccountStatusBanner />
        <div className="flex flex-col items-center gap-1">
        <img
          src={accueilFamilleAsset.url}
          alt="La bienveillance et la présence à domicile, quand vous en avez le plus besoin. Des compagnons vérifiés, proches de chez vous. Solélia Accompagnement crée le lien."
          style={{ width: "calc(100% + 3rem)", maxWidth: "none", marginLeft: "-1.5rem", marginRight: "-1.5rem" }}
          className="h-auto select-none"
          draggable={false}
        />
        <img
          src={unBesoinAsset.url}
          alt="Un besoin = un compagnon à proximité. 0 € d'abonnement, sans engagement."
          style={{ width: "calc(100% + 3rem)", maxWidth: "none", marginLeft: "-1.5rem", marginRight: "-1.5rem" }}
          className="h-auto select-none"
          draggable={false}
        />
        </div>
        <section className="w-full">
          <Button
            type="button"
            variant="ghost"
            id="audiences-toggle"
            aria-expanded={audiencesOpen}
            aria-controls="audiences-content"
            onClick={() => setAudiencesOpen((open) => !open)}
            className="h-auto min-h-20 w-full justify-between whitespace-normal rounded-2xl border-2 border-mission-violet bg-audience-surface px-4 py-3 text-left shadow-sm hover:bg-audience-peach"
          >
            <span className="flex flex-col items-start gap-1">
              <span className="text-base font-bold text-foreground">Pour vous ou pour vos proches{"\u00A0"}?</span>
              <span className="text-sm font-normal text-muted-foreground">Découvrez nos accompagnements</span>
            </span>
            <ChevronDown aria-hidden="true" className={`shrink-0 text-primary transition-transform duration-300 motion-reduce:transition-none ${audiencesOpen ? "rotate-180" : ""}`} />
          </Button>
          <div
            id="audiences-content"
            role="region"
            aria-labelledby="audiences-toggle"
            aria-hidden={!audiencesOpen}
            inert={!audiencesOpen}
            className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${audiencesOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="pt-2">
                <div className="mb-2 flex justify-end">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setAudiencesOpen(false)} className="gap-1 text-muted-foreground hover:text-foreground">
                    Fermer <X aria-hidden="true" />
                  </Button>
                </div>
                <div className="flex flex-col gap-2.5">
                  {([
                    { audience: "seniors", title: "Seniors autonomes", description: "Rompre l'isolement, partager une promenade, des discussions et les petits moments du quotidien dans la bonne humeur." },
                    { audience: "children", title: "Enfants (dès 3 ans)", description: "Une présence douce et attentionnée après l'école pour souffler et vous relayer en tant que parents." },
                    { audience: "maternity", title: "Grossesse & maternité", description: "Un coup de main bienveillant pour la maison et le quotidien quand le corps a besoin de repos." },
                    { audience: "recovery", title: "Retour d'hospitalisation & convalescence", description: "Une compagnie rassurante à la maison pour reprendre son rythme pas à pas, en toute sérénité." },
                    { audience: "injury", title: "Blessures & invalidité temporaire", description: "Un relais humain et attentionné, chaleureux et réactif, pour faciliter chaque journée et faire face aux imprévus le temps de la récupération." },
                  ] as const).map((item) => (
                    <article key={item.audience} className="flex items-center gap-3 rounded-2xl border border-audience-ring/60 bg-audience-surface p-3 shadow-sm">
                      <AudienceMedallion audience={item.audience} />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-bold leading-snug text-foreground">{item.title}</h3>
                        <p className="mt-1 text-sm leading-snug text-muted-foreground">{item.description}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>
        {nightClosed && (
          <div className="w-full bg-destructive/10 border-2 border-destructive/40 rounded-2xl p-4 text-center">
            {nightClosed === "evening" ? (
              <p className="text-sm font-semibold text-destructive">
                Pour un besoin rapide, la recherche d'un compagnon doit être lancée avant {MISSION_BUTTON_CUTOFF_LABEL}, afin de lui laisser le
                temps de répondre et de vous rejoindre.
              </p>
            ) : (
            <p className="text-sm font-semibold text-destructive">
              Solélia ne propose pas de mission entre {MISSION_END_LABEL} et {MISSION_START_LABEL}. Revenez sur la plateforme dans cette plage horaire
              pour réserver un compagnon.
            </p>
            )}
            <p className="text-xs text-muted-foreground mt-2">
              En cas d'urgence vitale, composez le 15 (SAMU).
            </p>
            <button type="button" onClick={() => setNightClosed(false)} className="mt-3 text-xs font-semibold underline">
              Fermer
            </button>
          </div>
        )}
        <button
          onClick={() => {
            const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
            if (nowMin < MISSION_START_LIMIT_MIN || nowMin >= MISSION_BUTTON_CUTOFF_MIN) {
              setNightClosed(
                nowMin >= MISSION_BUTTON_CUTOFF_MIN && nowMin < MISSION_END_LIMIT_MIN ? "evening" : "night",
              );
              return;
            }
            setRequestMode("asap"); setSimulateNoAnswer(false); setStep("form");
          }}
          className="btn-huge bg-primary text-primary-foreground hover:brightness-110 min-h-[180px] w-full flex flex-col items-center justify-center gap-2"
        >
          <span className="text-5xl">⚡</span>
          <span>Besoin rapidement</span>
          <span className="text-sm font-normal opacity-90">
            Nous recherchons activement un compagnon disponible à proximité
          </span>
        </button>
        <button
          onClick={() => { setRequestMode("scheduled"); setSimulateNoAnswer(false); setStep("form"); }}
          className="btn-huge border-[3px] border-mission-violet bg-mission-coral text-mission-coral-foreground min-h-[140px] w-full flex flex-col items-center justify-center gap-2"
        >
          <span className="text-4xl">📅</span>
          <span>Prendre un rendez-vous</span>
          <span className="text-sm font-normal text-mission-coral-foreground">
            Date et heure précises — compagnon au choix ou recherche automatique
          </span>
        </button>
        <MandatairePanel />
        <CguPanel />
        <p className="text-xs text-muted-foreground text-center max-w-xs">
          En cas d'urgence vitale, composez le <span className="font-bold text-foreground">15</span> (SAMU).
        </p>
      </div>
    );

  if (step === "form") {
    if (sessionLoading) return <p className="flex-1 grid place-items-center text-muted-foreground">Chargement…</p>;
    if (!session)
      return (
        <div className="flex-1 flex flex-col px-5 py-6 gap-4">
          <button
            type="button"
            onClick={() => (editRequest ? (setEditRequest(null), setStep("wait")) : setStep("home"))}
            className="text-base text-muted-foreground text-left"
          >
            ← Retour
          </button>
          <AuthCard
            title="Connectez-vous pour continuer"
            familyFields
            subtitle="Un compte est nécessaire pour réserver un compagnon."
            onSuccess={() => {}}
          />
        </div>
      );
    return (
      <FamilyForm
        key={editPick ? "pick" : "form"}
        mode={editPick ? "scheduled" : editRequest ? (editRequest.scheduledAt ? "scheduled" : "asap") : requestMode}
        initial={editPick && editRequest
          ? { ...editRequest, scheduledAt: editRequest.scheduledAt ?? null, autoSearch: false, preferredCompanionId: undefined, contractChoiceRequired: false }
          : editRequest}
        editId={editRequest?.id || undefined}
        inPlace={!editPick && !!editRequest?.paid && !editRequest?.scheduledAt}
        onSubmit={() => { setEditRequest(null); setEditPick(false); setStep("wait"); }}
        onBack={() => (editRequest ? (setEditRequest(null), setEditPick(false), setStep(editPick ? "home" : "wait")) : setStep("home"))}
      />
    );
  }

  return (
    <FamilyWait
      request={current}
      simulateNoAnswer={simulateNoAnswer}
      onSimulateNoAnswer={setSimulateNoAnswer}
      onEditRequest={(req, opts) => { const r = req ?? current; if (r) { setEditRequest(r); setEditPick(!!opts?.pickCompanion); setStep("form"); } }}
      onEditWithdrawn={(r) => { setEditRequest(r); setEditPick(false); setStep("form"); }}
      onDone={() => { store.clearCurrent(); setSimulateNoAnswer(false); setEditRequest(null); setStep("home"); }}
    />
  );
}


function FamilyForm({
  mode,
  onSubmit,
  onBack,
  initial,
  editId,
  inPlace,
}: {
  mode: "asap" | "scheduled";
  onSubmit: () => void;
  onBack: () => void;
  initial?: Request | null; // demande existante à modifier (données pré-remplies)
  editId?: string; // id de la demande remplacée à la validation
  inPlace?: boolean; // commande payée : mise à jour sur le même id, sans recréation
}) {
  // Extraction des commissions stockées dans extraInfo lors d'une édition
  const parsed = (() => {
    const text = initial?.extraInfo ?? "";
    const m = text.match(/^Commissions demandées dans le prolongement de la présence : (.*)(?:\n([\s\S]*))?$/);
    if (!m) return { commissions: [] as string[], rest: text };
    return { commissions: m[1].split(", ").filter(Boolean), rest: (m[2] ?? "").trim() };
  })();
  const [need, setNeed] = useState<NeedType>(initial?.need ?? "Présence et Compagnie");
  const [addressParts, setAddressParts] = useState(() => splitBookingAddress(initial?.address ?? ""));
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [durationHours, setDurationHours] = useState<number>(initial?.durationHours ?? 1);
  const [parcelWeight, setParcelWeight] = useState<string>(initial?.parcelWeight ?? "moins de 2 kg");
  const [parcelSize, setParcelSize] = useState<string>(initial?.parcelSize ?? "Petit (enveloppe / boîte à chaussures)");
  // default schedule: maintenant + 24 h, arrondi à l'heure supérieure ; hors 8h–18h => 10h00 le lendemain.
  // Un rendez-vous existant conserve sa valeur actuelle.
  const defaultSched = () => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (initial?.scheduledAt) {
      const d = new Date(initial.scheduledAt);
      d.setMinutes(0, 0, 0);
      return fmt(d);
    }
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (d.getMinutes() > 0 || d.getSeconds() > 0) d.setHours(d.getHours() + 1);
    d.setMinutes(0, 0, 0);
    if (d.getHours() < 8 || d.getHours() > 18) {
      d.setDate(d.getDate() + 1);
      d.setHours(10, 0, 0, 0);
    }
    return fmt(d);
  };
  const [when, setWhen] = useState<string>(defaultSched());
  const [minWhen] = useState(() => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });

  // Solélia ne propose pas de missions de nuit : fin de mission au plus tard à 21h00,
  // début au plus tôt à 6h00. Les constantes sont partagées au niveau module.
  const maxDurationFor = (w: string) => {
    if (!w) return 12;
    const d = new Date(w);
    const startMin = d.getHours() * 60 + d.getMinutes();
    return Math.min(12, Math.floor((MISSION_END_LIMIT_MIN - startMin) / 60));
  };
  const missionStartMin = when ? new Date(when).getHours() * 60 + new Date(when).getMinutes() : 12 * 60;
  // En mode asap, la mission démarre maintenant : on référence l'heure actuelle.
  const referenceStartMin =
    mode === "asap"
      ? new Date().getHours() * 60 + new Date().getMinutes()
      : missionStartMin;
  const maxDurationAllowed =
    mode === "asap"
      ? Math.floor((MISSION_END_LIMIT_MIN - referenceStartMin) / 60)
      : maxDurationFor(when);
  const nightBlocked =
    referenceStartMin < MISSION_START_LIMIT_MIN ||
    referenceStartMin + Math.max(1, durationHours) * 60 > MISSION_END_LIMIT_MIN;
  const [submitError, setSubmitError] = useState<null | "form" | "when" | "night" | "salary">(null);
  const submitErrorRef = useRef<HTMLParagraphElement>(null);
  const showSubmitError = (k: "form" | "when" | "night" | "salary") => {
    setSubmitError(k);
    setTimeout(() => submitErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  };

  const [autoSearch, setAutoSearch] = useState<boolean | null>(
    initial?.autoSearch !== undefined ? initial.autoSearch : null,
  );
  const [pickedCompanion, setPickedCompanion] = useState<string>(initial?.preferredCompanionId ?? "");
  const visibleCompanions = useVisibleCompanions(COMPANIONS);
  const [companionUnavailableNotice, setCompanionUnavailableNotice] = useState(false);

  const [childLevel, setChildLevel] = useState<string>(initial?.childLevel ?? "Primaire");
  const [childClass, setChildClass] = useState<string>(initial?.childClass ?? "");
  const [childAge, setChildAge] = useState<string>(initial?.childAge ?? "");
  const [childAges, setChildAges] = useState<string[]>(initial?.childAges ?? [""]);
  const [childrenCount, setChildrenCount] = useState<string>(
    initial?.childrenCount === "2 enfants"
      ? "2 enfants"
      : initial?.childrenCount && initial.childrenCount !== "1 enfant"
        ? "3 enfants"
        : "1 enfant",
  );
  const [escortDestination, setEscortDestination] = useState<string>(initial?.escortDestination ?? "À l'école");
  const [escortDetail, setEscortDetail] = useState<string>(initial?.escortDetail ?? "");
  const [extraInfo, setExtraInfo] = useState<string>(parsed.rest);
  const [missionInfo, setMissionInfo] = useState<string>(initial?.missionInfo ?? "");
  // Champ vide à l'ouverture, sauf modification d'une demande existante (salaire déjà renseigné).
  const [salaireNetHoraire, setSalaireNetHoraire] = useState<number>(initial?.salaryNetHourly ?? 0);
  const [salaireText, setSalaireText] = useState<string>(() => (initial?.salaryNetHourly != null ? formatPrice(initial.salaryNetHourly) : ""));
  const [acknowledgedLimits, setAcknowledgedLimits] = useState<Record<string, boolean>>({});
  
  const [complianceCheck, setComplianceCheck] = useState<ContractCheckResult | null>(null);
  const [whenError, setWhenError] = useState(false);
  // Panneau de simulation (tests)
  const [simCompanion, setSimCompanion] = useState<string>("");
  const [simWeeks, setSimWeeks] = useState(0);
  const [simHours, setSimHours] = useState(0);
  const [simInForce, setSimInForce] = useState(false);
  const [companionQuery, setCompanionQuery] = useState("");
  const [showAllCompanions, setShowAllCompanions] = useState(false);
  const { session: contractSession } = useSession();
  const contractFlow = useAppSetting("contract_flow_enabled", false).data === true;
  const dbInForce = useContractsInForce(contractSession?.user.id).data;
  const formQc = useQueryClient();
  const [restError, setRestError] = useState<string | null>(null);
  const selectedRestConflict = mode === "scheduled" && autoSearch === false && pickedCompanion ? cachedRestConflict(pickedCompanion, new Date(when).getTime()) : null;
  // Commissions extérieures rattachées à une présence à domicile (conformité SAP)
  const [commissions, setCommissions] = useState<string[]>(parsed.commissions);
  const [commissionCertified, setCommissionCertified] = useState(parsed.commissions.length > 0);

  const serviceCategories: { title: string; icon: string; services: { v: NeedType; icon: string }[] }[] = [
    {
      title: "À domicile",
      icon: "🏠",
      services: [
        { v: "Présence et Compagnie", icon: "🤝" },
        { v: "Aide à la préparation des repas", icon: "🍲" },
        { v: "Ménage / rangement intérieur", icon: "🧹" },
        { v: "Jardinage extérieur", icon: "🌿" },
        { v: "Rangement extérieur", icon: "🧺" },
        { v: "Petit bricolage", icon: "🔧" },
        { v: "Aide administrative", icon: "📄" },
      ],
    },
    {
      title: "Accompagnement extérieur",
      icon: "🚶",
      services: [
        { v: "Accompagnement d'un adulte", icon: "🧑‍🤝‍🧑" },
        { v: "Enfants de plus de 3 ans", icon: "🚸" },
      ],
    },
    {
      title: "Enfants de plus de 3 ans à domicile",
      icon: "🧸",
      services: [
        { v: "Garde d'enfants", icon: "🧸" },
        { v: "Aide aux devoirs", icon: "📚" },
      ],
    },
  ];
  const categoryForNeed = (selected: NeedType) =>
    serviceCategories.find((category) => category.services.some((service) => service.v === selected))?.title ?? "À domicile";
  const [openCategory, setOpenCategory] = useState(() => categoryForNeed(initial?.need ?? "Présence et Compagnie"));

  const PRESENCE_SUBTITLE =
    "Présence bienveillante au domicile (inclut dans son prolongement les petites commissions : courses, pharmacie, colis, promenade d'animaux)";
  const COMMISSION_OPTIONS = [
    "💊 Médicaments / pharmacie",
    "🛒 Courses",
    "📦 Retrait ou dépôt d'un colis",
    "🐕 Animaux (sortir ou nourrir)",
  ];

  const isHomework = need === "Aide aux devoirs";
  const isChildcare = need === "Garde d'enfants";
  const isEscortChild = need === "Enfants de plus de 3 ans";
  const isChildNeed = isHomework || isChildcare || isEscortChild;
  const isMultiChild = isChildcare || isEscortChild;
  const childCountNum =
    childrenCount === "1 enfant"
      ? 1
      : childrenCount === "2 enfants"
        ? 2
        : 3;
  const extraChildren = isMultiChild ? childCountNum - 1 : 0;
  // Pré-remplissage adresse/téléphone depuis le compte (modifiable pour cette réservation uniquement).
  const { session: formSession } = useSession();
  useEffect(() => {
    if (initial || !formSession) return;
    supabase
      .from("profiles")
      .select("address_line,postal_code,city,phone")
      .eq("id", formSession.user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        setAddressParts((prev) =>
          prev.street || prev.postalCode || prev.city
            ? prev
            : { street: data.address_line ?? "", postalCode: data.postal_code ?? "", city: data.city ?? "" },
        );
        setPhone((prev) => prev || (data.phone ?? ""));
      });
  }, [formSession?.user.id, initial]);
  // Synchronise le tableau des âges avec le nombre d'enfants (tronque ou complète).
  const syncAges = (n: number) =>
    setChildAges((prev) => {
      const next = prev.slice(0, n);
      while (next.length < n) next.push("");
      return next;
    });
  const isCleaning = need === "Ménage / rangement intérieur";
  const isGardening = need === "Jardinage extérieur";
  const isOutdoorTidying = need === "Rangement extérieur";

  const [continuity, setContinuity] = useState(initial?.continuityCertified ?? false);
  const isOutdoor =
    need === "Retrait ou dépôt d'un colis" || need === "Pharmacie" || need === "Courses urgentes";
  const costEstimate = estimateMissionCost(salaireNetHoraire, durationHours);
  const addressCheck = bookingAddressSchema.safeParse(addressParts);
  const address = `${addressParts.street.trim()}, ${addressParts.postalCode.trim()} ${addressParts.city.trim()}`;
  const requiresLimitsAcknowledgement = isCleaning || isGardening || isOutdoorTidying;
  const requiresFiscalAcknowledgement = need === "Petit bricolage";
  const okAcknowledgement = !(requiresLimitsAcknowledgement || requiresFiscalAcknowledgement) || !!acknowledgedLimits[need];
  const setAcknowledged = (checked: boolean) => setAcknowledgedLimits((prev) => ({ ...prev, [need]: checked }));

  const createAndGo = async (companionOverride?: string, contract?: { contractId: string; deadline: number }) => {
    if (!isValidHourlyNet(salaireNetHoraire, need)) {
      setShowErrors(true);
      showSubmitError("salary");
      return;
    }
    const companion = companionOverride ?? pickedCompanion;
    if (companion && !isCompanionVisible(companion)) {
      setPickedCompanion("");
      setAutoSearch(false);
      setCompanionUnavailableNotice(true);
      setShowContractQ(false);
      return;
    }
    const scheduledAt = mode === "scheduled" ? new Date(when).getTime() : null;
    if (scheduledAt && companion && autoSearch === false && contractSession) {
      try {
        const fresh = await formQc.fetchQuery({ ...myContractsOptions(contractSession.user.id), staleTime: 0 });
        setCalendarContracts(contractSession.user.id, fresh);
        const conflict = contractRestConflict(fresh, contractSession.user.id, companion, scheduledAt);
        if (conflict) { setRestError(restConflictMessage(conflict)); return; }
      } catch { setRestError("Impossible de vérifier les jours de repos du contrat. Réessayez."); return; }
    }
    const existingContract = scheduledAt && companion && autoSearch === false ? cachedInForceContract(companion, scheduledAt) : undefined;
    const dh = durationHours;
    const isParcel = need === "Retrait ou dépôt d'un colis";
    const data: Parameters<typeof store.createRequest>[0] = {
      ...(contract ? { id: contractMissionId, contractId: contract.contractId, contractAnswerDeadline: contract.deadline } : {}),
      ...(!contract && existingContract ? { contractId: existingContract.id } : {}),
      need,
      address,
      phone,
      scheduledAt,
      flow: mode === "scheduled" ? "scheduled" : "sos",
      autoSearch: mode === "scheduled" ? Boolean(autoSearch) : true,
      preferredCompanionId:
        mode === "scheduled" && autoSearch === false && companion ? companion : undefined,
      durationHours: dh,
      salaryNetHourly: salaireNetHoraire,

      parcelWeight: isParcel ? parcelWeight : undefined,
      parcelSize: isParcel ? parcelSize : undefined,
      childLevel: isHomework ? childLevel : undefined,
      childClass: isHomework && childClass.trim() ? childClass.trim() : undefined,
      childAge: isHomework && childAge.trim() ? childAge.trim() : undefined,
      childAges: isMultiChild ? childAges.slice(0, childCountNum).map((a) => a.trim()) : undefined,
      childrenCount: isMultiChild ? childrenCount : undefined,
      escortDestination: isEscortChild ? escortDestination : undefined,
      escortDetail: isEscortChild && escortDestination === "Autre" ? escortDetail : undefined,
      extraInfo:
        [
          need === "Présence et Compagnie" && commissions.length > 0
            ? `Commissions demandées dans le prolongement de la présence : ${commissions.join(", ")}`
            : "",
          extraInfo.trim(),
        ]
          .filter(Boolean)
          .join("\n") || undefined,
      missionInfo: missionInfo.trim() || undefined,
      continuityCertified:
        isOutdoor
          ? continuity
          : need === "Présence et Compagnie" && commissions.length > 0
            ? commissionCertified
            : undefined,
    };
    if (inPlace && editId) {
      // Commande confirmée et payée : vraie mise à jour sur le même id
      // (paid, student, statut et créneau conservés).
      const { scheduledAt: _s, flow: _f, autoSearch: _a, preferredCompanionId: _p, ...patch } = data;
      store.updateRequest(editId, patch);
      onSubmit();
      return;
    }
    store.createRequest(data);
    // En cas de modification, l'ancienne demande est remplacée par la nouvelle.
    if (editId) store.discardRequest(editId);
    onSubmit();
  };

  // Injecte les missions fictives (et contrats en vigueur simulés) du panneau de test.
  const simTarget = simCompanion || pickedCompanion || COMPANIONS[0].id;
  const injectSimulations = () => {
    const bookingTs = mode === "scheduled" ? new Date(when).getTime() : Date.now();
    const sims: Request[] = [];
    const weekStart = startOfWeek(new Date(bookingTs), { weekStartsOn: 1 });
    const targets = simTarget === "all" ? COMPANIONS : COMPANIONS.filter((c) => c.id === simTarget);
    for (const companionObj of targets) {
      const base = { need: "Présence et Compagnie" as NeedType, address: "Simulation", city: "Simulation", phone: "", seniorName: "Vous", status: "accepted" as const, student: companionObj };
      for (let i = 1; i <= simWeeks; i++) {
        const d = subWeeks(weekStart, i).getTime() + 24 * 60 * 60 * 1000;
        sims.push({ ...base, id: `sim-${companionObj.id}-w${i}`, createdAt: d, scheduledAt: d, durationHours: 1 });
      }
      if (simHours > 0) {
        const d = weekStart.getTime() + 60 * 60 * 1000;
        sims.push({ ...base, id: `sim-${companionObj.id}-h`, createdAt: d, scheduledAt: d, durationHours: simHours });
      }
    }
    store.setSimulatedRequests(sims);
    setSimulatedInForce(new Set(simInForce ? targets.map((c) => c.id) : []));
  };
  // Décision unique : getPairState si le parcours contrat est actif, sinon contrôle historique.
  const evaluatePair = (companionId: string): { state: PairState; check: ContractCheckResult } => {
    const bookingTs = new Date(when).getTime();
    const requests = store.getState().requests.filter((r) => r.id !== editId);
    const check = checkContractRequirement(companionId, bookingTs, durationHours, requests);
    const state: PairState = contractFlow
      ? getPairState({ companionId, bookingTs, durationHours, requests, inForceRefs: getInForceRefs(dbInForce) })
      : check.requiresContract ? "threshold_reached" : "free";
    return { state, check };
  };

  const [showErrors, setShowErrors] = useState(false);
  const [showContractQ, setShowContractQ] = useState(false);
  const [shortNotice, setShortNotice] = useState<"threshold_reached" | "in_force" | null>(null);
  useEffect(() => {
    if (!pickedCompanion || isCompanionVisible(pickedCompanion)) return;
    setPickedCompanion("");
    setAutoSearch(false);
    setCompanionUnavailableNotice(true);
    setComplianceCheck(null);
    setShowContractQ(false);
    setShortNotice(null);
  }, [pickedCompanion, visibleCompanions]);
  // Identifiant de la mission liée au contrat (first_mission_id), connu avant la signature.
  const [contractMissionId] = useState(() => `req-${crypto.randomUUID()}`);
  const okStreet = bookingAddressSchema.shape.street.safeParse(addressParts.street).success;
  const okPostalCode = bookingAddressSchema.shape.postalCode.safeParse(addressParts.postalCode).success;
  const okCity = bookingAddressSchema.shape.city.safeParse(addressParts.city).success;
  const okAddress = addressCheck.success;
  const okPhone = !!phone.trim();
  const okCommission = !(need === "Présence et Compagnie" && commissions.length > 0 && !commissionCertified);
  const okContinuity = !(isOutdoor && !continuity);
  const okChildAge = !(isHomework && (!childAge.trim() || Number(childAge) < 3));
  const okChildAgeAt = (i: number) => !(isMultiChild && (!(childAges[i] ?? "").trim() || Number(childAges[i]) < 3));
  const okWho = !(mode === "scheduled" && (autoSearch === null || (!autoSearch && !pickedCompanion)));
  const formValid =
    okAddress && okPhone && okCommission && okContinuity && okChildAge &&
    Array.from({ length: isMultiChild ? childCountNum : 0 }, (_, i) => okChildAgeAt(i)).every(Boolean) &&
    okWho && okAcknowledgement;
  const bad = (ok: boolean) => showErrors && !ok;
  const errCls = (ok: boolean) => (bad(ok) ? " border-destructive bg-destructive/5" : "");
  const Missing = ({ ok, text }: { ok: boolean; text: string }) =>
    bad(ok) ? <p className="text-xs font-semibold text-destructive mt-1">{text}</p> : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestError(null);
    if (mode === "scheduled" && autoSearch === false && pickedCompanion && !isCompanionVisible(pickedCompanion)) {
      setPickedCompanion("");
      setCompanionUnavailableNotice(true);
      return;
    }
    if (mode === "scheduled" && autoSearch === false && pickedCompanion && contractSession) {
      try {
        const fresh = await formQc.fetchQuery({ ...myContractsOptions(contractSession.user.id), staleTime: 0 });
        setCalendarContracts(contractSession.user.id, fresh);
        const conflict = contractRestConflict(fresh, contractSession.user.id, pickedCompanion, new Date(when).getTime());
        if (conflict) { setRestError(restConflictMessage(conflict)); return; }
      } catch { setRestError("Impossible de vérifier les jours de repos du contrat. Réessayez."); return; }
    }
    if (!isValidHourlyNet(salaireNetHoraire, need)) {
      setShowErrors(true);
      showSubmitError("salary");
      return;
    }
    if (!formValid) {
      setShowErrors(true);
      showSubmitError("form");
      return;
    }
    setShowErrors(false);
    setSubmitError(null);
    if (!addressCheck.success || !phone.trim() || !okAcknowledgement) return;
    if (need === "Présence et Compagnie" && commissions.length > 0 && !commissionCertified) return;
    if (isOutdoor && !continuity) return;
    if (isHomework && (!childAge.trim() || Number(childAge) < 3)) return;
    if (
      isMultiChild &&
      childAges.slice(0, childCountNum).some((a) => !a.trim() || Number(a) < 3)
    )
      return;
    if (mode === "scheduled" && (autoSearch === null || (!autoSearch && !pickedCompanion))) return;

    // Un rendez-vous doit être pris au moins 24 h à l'avance.
    if (mode === "scheduled" && new Date(when).getTime() - Date.now() < 24 * 60 * 60 * 1000) {
      setWhenError(true);
      showSubmitError("when");
      return;
    }
    setWhenError(false);

    // Aucune mission de nuit : durée minimale 1 h, créneau entre 6h00 et 21h00.
    {
      const startMin = mode === "asap"
        ? new Date().getHours() * 60 + new Date().getMinutes()
        : missionStartMin;
      if (
        !(durationHours >= 1) ||
        startMin < MISSION_START_LIMIT_MIN ||
        startMin + Math.max(1, durationHours) * 60 > MISSION_END_LIMIT_MIN
      ) {
        showSubmitError("night");
        return;
      }
    }

    injectSimulations();
    if (mode === "scheduled" && autoSearch === false && pickedCompanion) {
      const { state, check } = evaluatePair(pickedCompanion);
      // Contrat applicable : rappel non bloquant du délai de prévenance.
      if (contractFlow && (state === "threshold_reached" || state === "in_force") && !meetsContractNotice(new Date(when).getTime(), Date.now())) {
        setShortNotice(state);
        return;
      }
      if (state === "threshold_reached") {
        setComplianceCheck(check);
        return;
      }
    }
    createAndGo();
  };

  // Parcours contrat actif : le questionnaire 1 (CDI/CDD) remplace le formulaire.
  // Placé après tous les hooks ; l'état du formulaire est conservé au retour.
  if (showContractQ && contractFlow && pickedCompanion) {
    return (
      <ContractFlow
        companionId={pickedCompanion}
        companionName={COMPANIONS.find((c) => c.id === pickedCompanion)?.firstName ?? "ce compagnon"}
        missionTs={mode === "scheduled" ? new Date(when).getTime() : Date.now()}
        durationHours={durationHours}
        mission={{ address, need, salaryNet: salaireNetHoraire }}
        missionId={contractMissionId}
        onBack={() => setShowContractQ(false)}
        onSigned={(signed) => {
          setShowContractQ(false);
          createAndGo(undefined, signed);
        }}
      />
    );
  }

  return (
    <form onSubmit={submit} className="flex-1 flex flex-col px-5 py-6 gap-6">
      <button type="button" onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
      {companionUnavailableNotice && <p role="alert" className="rounded-2xl border-2 border-destructive bg-destructive/10 p-3 text-base font-semibold text-destructive">Ce compagnon n'est plus disponible</p>}
      {(restError || selectedRestConflict) && <p role="alert" className="text-base font-semibold text-destructive">{restError ?? (selectedRestConflict ? restConflictMessage(selectedRestConflict) : "")}</p>}
      <div className={`rounded-2xl p-3 text-sm font-semibold text-center ${mode === "asap" ? "bg-primary/10 text-primary" : "bg-accent text-foreground"}`}>
        {mode === "asap" ? "Besoin rapidement" : "📅 Prendre un rendez-vous"}
      </div>
      {mode === "asap" && nightBlocked && (
        <p className="text-xs font-semibold text-destructive">
          Solélia ne propose pas de mission au-delà de {MISSION_END_LABEL} ni avant {MISSION_START_LABEL}. Pour un besoin urgent de nuit,
          rapprochez-vous d'un service de soins infirmiers à domicile ou d'une structure spécialisée.
          En cas d'urgence vitale, composez le 15 (SAMU).
        </p>
      )}
      <div>
        <label className="block text-lg font-bold mb-3">De quoi avez-vous besoin ?</label>
        <div className="flex flex-col gap-3">
          {serviceCategories.map((category) => {
            const isOpen = openCategory === category.title;
            const containsSelection = category.services.some((service) => service.v === need);
            return (
              <div key={category.title} className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isOpen) {
                      setOpenCategory("");
                      return;
                    }
                    setOpenCategory(category.title);
                    const firstService = category.services[0];
                    if (firstService) setNeed(firstService.v);
                  }}
                  aria-expanded={isOpen}
                  className={`w-full min-h-16 px-4 py-3 rounded-2xl border-2 flex items-center gap-3 text-left transition-all ${
                    containsSelection ? "border-primary bg-primary text-primary-foreground" : "border-primary/40 bg-primary/10 text-foreground"
                  }`}
                >
                  <span className="text-3xl" aria-hidden="true">{category.icon}</span>
                  <span className="flex-1 text-base font-bold leading-tight">{category.title}</span>
                  <span className={`text-xl ${containsSelection ? "text-primary-foreground" : "text-primary"}`} aria-hidden="true">{isOpen ? "−" : "+"}</span>
                </button>
                {isOpen && (
                  <div className="flex flex-col gap-2 pl-3">
                    {category.services.map((service) => (
                      <button
                        key={service.v}
                        type="button"
                        onClick={() => setNeed(service.v)}
                        className={`w-full min-h-12 px-3 py-2 rounded-2xl border-2 flex items-center gap-3 text-left transition-all ${
                          need === service.v ? "border-primary bg-accent" : "border-border bg-card"
                        }`}
                      >
                        <span className="text-2xl" aria-hidden="true">{service.icon}</span>
                        <span className="flex-1">
                          <NeedLabel need={service.v} />
                          {service.v === "Présence et Compagnie" && (
                            <span className="block text-xs font-medium text-muted-foreground mt-1 leading-snug">
                              {PRESENCE_SUBTITLE}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {need === "Présence et Compagnie" && (
        <div className="flex flex-col gap-3">
          <label className="block text-lg font-bold">Petites commissions en complément (optionnel)</label>
          <div className="grid grid-cols-2 gap-2">
            {COMMISSION_OPTIONS.map((opt) => {
              const checked = commissions.includes(opt);
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    setCommissions((prev) =>
                      checked ? prev.filter((c) => c !== opt) : [...prev, opt],
                    )
                  }
                  className={`p-3 rounded-2xl border-2 text-sm font-semibold text-left transition-all ${
                    checked ? "border-primary bg-accent" : "border-border bg-card"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {commissions.length > 0 && (
            <label className={"flex items-start gap-3 rounded-2xl border-2 border-warning/50 bg-warning/10 p-4 cursor-pointer" + errCls(okCommission)}>
              <input
                type="checkbox"
                checked={commissionCertified}
                onChange={(e) => setCommissionCertified(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 accent-primary"
              />
              <span className="text-sm font-semibold leading-snug">
                Je certifie que cette demande de commission ou service extérieur est effectuée dans le
                prolongement direct d'une présence à domicile.
              </span>
            </label>
          )}
          <Missing ok={okCommission} text="Certification obligatoire" />
        </div>
      )}
      {isChildNeed && (
        <div className="flex flex-col gap-4">
          <div className="bg-accent rounded-2xl p-3 text-sm">
            👶 Services enfants accessibles <b>à partir de 3 ans</b>.
          </div>
          {isHomework && (
            <div>
              <label className="block text-lg font-bold mb-2">Âge de l'enfant</label>
              <input
                type="number"
                min={3}
                max={17}
                value={childAge}
                onChange={(e) => setChildAge(e.target.value)}
                placeholder="Ex. 6"
                className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okChildAge)}
              />
              {!childAge.trim() && <Missing ok={okChildAge} text="Champ obligatoire" />}
              {childAge && Number(childAge) < 3 && (
                <p className="text-sm text-destructive mt-2">
                  Les missions avec enfant sont réservées aux enfants de 3 ans et plus.
                </p>
              )}
            </div>
          )}
          {isMultiChild && (
            <div>
              <label className="block text-lg font-bold mb-2">Nombre d'enfants</label>
              <div className="grid grid-cols-3 gap-2">
                {["1 enfant", "2 enfants", "3 enfants"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setChildrenCount(c);
                      syncAges(
                        c === "1 enfant"
                          ? 1
                          : c === "2 enfants"
                            ? 2
                            : 3,
                      );
                    }}
                    className={`py-3 px-2 rounded-2xl border-2 text-sm font-bold transition-all ${
                      childrenCount === c ? "border-primary bg-accent" : "border-border bg-card"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          )}
          {isMultiChild && (
            <div className="flex flex-col gap-4">
              {Array.from({ length: childCountNum }, (_, i) => (
                <div key={i}>
                  <label className="block text-lg font-bold mb-2">Âge de l'enfant {i + 1}</label>
                  <input
                    type="number"
                    min={3}
                    max={17}
                    value={childAges[i] ?? ""}
                    onChange={(e) =>
                      setChildAges((prev) => {
                        const next = [...prev];
                        next[i] = e.target.value;
                        return next;
                      })
                    }
                    placeholder="Ex. 6"
                    className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okChildAgeAt(i))}
                  />
                  {!(childAges[i] ?? "").trim() && <Missing ok={okChildAgeAt(i)} text="Champ obligatoire" />}
                  {childAges[i] && Number(childAges[i]) < 3 && (
                    <p className="text-sm text-destructive mt-2">
                      Les missions avec enfant sont réservées aux enfants de 3 ans et plus.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
          {isHomework && (
            <div>
              <label className="block text-lg font-bold mb-2">Niveau scolaire</label>
              <div className="grid grid-cols-2 gap-2">
                {["Primaire", "Collège", "Lycée"].map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setChildLevel(l)}
                    className={`py-3 px-3 rounded-2xl border-2 text-sm font-bold transition-all ${
                      childLevel === l ? "border-primary bg-accent" : "border-border bg-card"
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <label className="block text-lg font-bold mt-4 mb-2">Classe de l'enfant</label>
              <div className="grid grid-cols-3 gap-2">
                {(childLevel === "Primaire"
                  ? ["CP", "CE1", "CE2", "CM1", "CM2"]
                  : childLevel === "Collège"
                    ? ["6e", "5e", "4e", "3e"]
                    : ["Seconde", "Première", "Terminale"]
                ).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setChildClass(c)}
                    className={`py-3 px-2 rounded-2xl border-2 text-sm font-bold transition-all ${
                      childClass === c ? "border-primary bg-accent" : "border-border bg-card"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          )}
          {isEscortChild && (
            <div>
              <label className="block text-lg font-bold mb-2">Accompagner l'enfant…</label>
              <div className="grid grid-cols-1 gap-2">
                {[
                  "À l'école",
                  "À une activité sportive",
                  "À une activité artistique",
                  "Chez un ami",
                  "À la bibliothèque",
                  "Autre",
                ].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setEscortDestination(d)}
                    className={`py-3 px-3 rounded-2xl border-2 text-sm font-bold text-left transition-all ${
                      escortDestination === d ? "border-primary bg-accent" : "border-border bg-card"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              {escortDestination === "Autre" && (
                <div className="mt-3">
                  <input
                    value={escortDetail}
                    onChange={(e) => setEscortDetail(e.target.value)}
                    placeholder="Précisez la demande"
                    className="w-full px-4 py-3 rounded-2xl border-2 border-border bg-card text-base focus:border-primary outline-none"
                  />
                  <ServiceLimitsNotice />
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {requiresLimitsAcknowledgement && (
        <div className={bad(okAcknowledgement) ? "rounded-2xl border-2 border-destructive p-2" : ""}>
          <ServiceLimitsNotice
            hideBase
            className="mt-0"
            extra={
              isGardening
                ? "Le compagnon ne peut utiliser aucun outil motorisé dangereux (tronçonneuse, taille-haie thermique, débroussailleuse), ne peut intervenir en hauteur (élagage, taille d'arbres) ni utiliser de produits phytosanitaires professionnels. Seuls les petits travaux d'entretien courant sont autorisés (tonte, désherbage manuel, arrosage, petit rangement)."
                : isOutdoorTidying
                  ? "Le compagnon ne peut utiliser aucun outil motorisé dangereux, ni intervenir en hauteur, ni porter de charges lourdes au-delà de ce qui est raisonnable pour une personne seule."
                  : "Le compagnon ne peut effectuer aucun nettoyage en hauteur sans équipement adapté (vitres extérieures, lustres), ni utiliser de produits d'entretien professionnels ou dangereux. Seul l'entretien courant du logement est autorisé (rangement, dépoussiérage, sols, vaisselle, linge)."
            }
          >
            {isGardening && (
              <div className="rounded-2xl border-2 border-border bg-accent p-3 text-xs leading-relaxed mt-2">
                🌿 Petits travaux de jardinage : plafond fiscal spécifique de 5 000 € par an et par foyer fiscal
                pour le crédit d'impôt (distinct du plafond global des autres services à la personne).
              </div>
            )}
            <label className="flex items-center gap-3 mt-3 text-sm font-semibold cursor-pointer">
              <input type="checkbox" checked={!!acknowledgedLimits[need]} onChange={(e) => setAcknowledged(e.target.checked)} className="h-5 w-5 shrink-0 accent-primary" />
              Je certifie en avoir pris connaissance.
            </label>
          </ServiceLimitsNotice>
          <Missing ok={okAcknowledgement} text="Veuillez confirmer avoir pris connaissance de ces informations." />
        </div>
      )}
      {requiresFiscalAcknowledgement && (
        <div className={bad(okAcknowledgement) ? "rounded-2xl border-2 border-destructive p-2" : ""}>
          <div className="rounded-2xl border-2 border-border bg-accent p-3 text-xs leading-relaxed">
            🔧 Petit bricolage : plafond fiscal spécifique de 500 € par an et par foyer fiscal pour le crédit
            d'impôt, limité à 2h par intervention (distinct du plafond global des autres services à la personne).
            <label className="flex items-center gap-3 mt-3 text-sm font-semibold cursor-pointer">
              <input type="checkbox" checked={!!acknowledgedLimits[need]} onChange={(e) => setAcknowledged(e.target.checked)} className="h-5 w-5 shrink-0 accent-primary" />
              Je certifie en avoir pris connaissance.
            </label>
          </div>
          <Missing ok={okAcknowledgement} text="Veuillez confirmer avoir pris connaissance de ce plafond." />
        </div>
      )}
      <div>
        <label className="block text-lg font-bold mb-2">Durée souhaitée</label>
        <p className="text-sm text-muted-foreground mb-3">
          Indiquez le temps d'intervention souhaité.
        </p>
        {mode === "scheduled" && when && (
          <p className="text-xs text-muted-foreground mb-3">
            Les durées proposées dépendent de l'heure de début : la mission doit se terminer au plus tard à
            21 h 00 (maximum {Math.max(1, maxDurationAllowed)} h pour un début à{" "}
            {new Date(when).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}).
          </p>
        )}
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3, 4].map((h) => (
            <button
              key={h}
              type="button"
              disabled={h > maxDurationAllowed}
              onClick={() => setDurationHours(h)}
              className={`py-3 rounded-2xl border-2 text-base font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                durationHours === h ? "border-primary bg-accent" : "border-border bg-card"
              }`}
            >
              {h}h
            </button>
          ))}
          <button
            type="button"
            disabled={maxDurationAllowed < 5}
            onClick={() => setDurationHours((d) => (d >= 5 ? d : 5))}
            className={`py-3 rounded-2xl border-2 text-base font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
              durationHours >= 5 ? "border-primary bg-accent" : "border-border bg-card"
            }`}
          >
            5h et plus
          </button>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          ⚖️ Au-delà de 3h par semaine avec le même compagnon, un contrat de travail écrit devient obligatoire
          (art. L1271-5 du Code du travail).
        </p>
        {durationHours >= 5 && (
          <div className="mt-3">
            <p className="text-sm font-semibold mb-1">Durée précise : {durationHours}h</p>
            <input
              type="range"
              min={5}
              max={Math.max(5, maxDurationAllowed)}
              step={1}
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </div>
        )}
        <ServiceFeeHint className="mt-2" />
      </div>
      <div className="bg-card rounded-2xl p-5 border-2 border-border">
        <label htmlFor="salaire-net" className="block text-lg font-bold">Salaire horaire net (€)</label>
        <div className="flex items-center gap-2 mt-3">
          <input
            id="salaire-net"
            type="text"
            inputMode="decimal"
            value={salaireText}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9.,]/g, "");
              setSalaireText(raw);
              const n = Number(raw.replace(",", "."));
              setSalaireNetHoraire(raw.trim() === "" || !Number.isFinite(n) ? 0 : n);
            }}
            onBlur={() => {
              if (salaireNetHoraire > 0) setSalaireText(formatPrice(salaireNetHoraire));
            }}
            placeholder={`Au moins ${formatPrice(minHourlyNetFor(need))}`}
            aria-invalid={bad(isValidHourlyNet(salaireNetHoraire, need))}
            className={`flex-1 min-w-0 w-full px-5 py-4 rounded-2xl border-2 bg-background text-lg outline-none ${bad(isValidHourlyNet(salaireNetHoraire, need)) ? "border-destructive focus:border-destructive" : "border-border focus:border-primary"}`}
          />
          <span className="shrink-0 text-lg font-bold">€/h</span>
        </div>
        <p className="text-sm text-foreground mt-2">
          Minimum conventionnel pour ce service : {formatPrice(minHourlyNetFor(need))} € net/h ({levelFor(need)}),
          congés payés de 10 % inclus. Vous fixez librement le salaire de votre compagnon, à partir de ce minimum.
        </p>
        {extraChildren > 0 && !isHomework && (
          <p className="text-sm font-bold text-foreground mt-1">
            Solélia recommande d'ajouter 1 € par enfant supplémentaire.
          </p>
        )}
        {isValidHourlyNet(salaireNetHoraire, need) && (
          <p className="text-sm font-semibold mt-2">Soit un salaire de {formatPrice(durationHours * salaireNetHoraire)} € net à verser au salarié</p>
        )}
        <div className="h-px bg-border my-3" />
        <p className="text-sm font-semibold">
          <span className="text-2xl font-black text-foreground">+ </span>
          Frais de service Solélia Accompagnement : {formatPrice(SERVICE_FEE)} €
        </p>
        {sapDeclarationActive && (
          <p className="text-xs text-muted-foreground mt-2">
            Également éligible au crédit d'impôt de 50 %, versé l'année suivante.
          </p>
        )}
        {isValidHourlyNet(salaireNetHoraire, need) && (
          <div className="mt-4 space-y-1">
            <p className="text-base font-semibold">
              Coût total avant crédit d'impôt (salaire + cotisations URSSAF + frais de service) : {formatPrice(costEstimate.avant)} €
            </p>
            <p className="text-lg font-black text-success">
              {sapDeclarationActive
                ? "Coût total après crédit d'impôt (-50 %)"
                : "Coût total après crédit d'impôt (-50 % sur le salaire et les cotisations)"} : {formatPrice(costEstimate.apres)} €
            </p>
            <p className="text-xs text-muted-foreground mt-2">
              Estimation indicative : le montant définitif du salaire et des cotisations est calculé par l'URSSAF.
            </p>
          </div>
        )}
      </div>
      {need === "Retrait ou dépôt d'un colis" && (
        <div className="flex flex-col gap-4">
          <div>
            <label className="block text-lg font-bold mb-2">Poids du colis</label>
            <div className="grid grid-cols-2 gap-2">
              {["moins de 2 kg", "2 à 5 kg", "5 à 10 kg", "plus de 10 kg"].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setParcelWeight(w)}
                  className={`py-3 px-3 rounded-2xl border-2 text-sm font-bold transition-all ${
                    parcelWeight === w ? "border-primary bg-accent" : "border-border bg-card"
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-lg font-bold mb-2">Taille du colis</label>
            <div className="grid grid-cols-1 gap-2">
              {[
                "Petit (enveloppe / boîte à chaussures)",
                "Moyen (carton type micro-ondes)",
                "Grand (encombrant, à deux mains)",
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setParcelSize(s)}
                  className={`py-3 px-3 rounded-2xl border-2 text-sm font-bold text-left transition-all ${
                    parcelSize === s ? "border-primary bg-accent" : "border-border bg-card"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {mode === "scheduled" && (
        <div>
          <label className="block text-lg font-bold mb-2">Date et heure</label>
          <input
            type="datetime-local"
            value={when}
            min={minWhen}
            onChange={(e) => {
              setWhen(e.target.value);
              setWhenError(false);
              setDurationHours((d) => {
                const base = !Number.isFinite(d) || d < 1 ? 1 : d;
                return Math.max(1, Math.min(base, maxDurationFor(e.target.value)));
              });
            }}
            className={`block w-full min-w-0 min-h-[60px] appearance-none px-5 py-4 rounded-2xl border-2 bg-card text-lg outline-none ${
              whenError ? "border-destructive" : "border-border focus:border-primary"
            }`}
          />
          {whenError && (
            <p className="text-xs font-semibold text-destructive mt-1">
              Un rendez-vous doit être réservé au moins 24 h à l'avance. Pour un besoin plus proche, utilisez
              « Besoin rapidement », sans délai minimum.
            </p>
          )}
          {nightBlocked && (
            <p className="text-xs font-semibold text-destructive mt-2">
              Solélia propose des missions jusqu'à {MISSION_END_LABEL} maximum. Pour un besoin de présence de nuit ou de surveillance
              pendant le sommeil, ce type de prestation ne relève pas de notre plateforme — rapprochez-vous d'un service
              de soins infirmiers à domicile ou d'une structure spécialisée.
            </p>
          )}
        </div>
      )}
      <div>
        <label className="block text-lg font-bold mb-2">Précisions sur la mission</label>
        <textarea
          value={missionInfo}
          onChange={(e) => setMissionInfo(e.target.value)}
          rows={3}
          placeholder="Ex. faire réviser les tables de multiplication à mon fils, commencer par une promenade en arrivant, j'ai mis une machine à laver en route, pensez à l'étendre…"
          className="w-full px-4 py-3 rounded-2xl border-2 border-border bg-card text-base focus:border-primary outline-none"
        />
      </div>
      {mode === "scheduled" && (
        <div>
          <label className="block text-lg font-bold mb-2">Qui doit venir ?</label>
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => {
                setAutoSearch(true);
                setPickedCompanion("");
              }}
              className={`flex-1 rounded-2xl border-2 p-4 text-left text-sm ${
                autoSearch === true ? "border-primary bg-accent" : bad(autoSearch !== null) ? "border-destructive bg-destructive/5" : "border-border bg-card"
              }`}
            >
              <b>🔍 Recherche automatique</b>
              <span className="block text-xs text-muted-foreground mt-1">
                Votre demande est envoyée à tous les compagnons libres sur ce créneau. Le premier à accepter valide le
                rendez-vous.
              </span>
            </button>
            <button
              type="button"
              onClick={() => setAutoSearch(false)}
              className={`flex-1 rounded-2xl border-2 p-4 text-left text-sm ${
                autoSearch === false ? "border-primary bg-accent" : bad(autoSearch !== null) ? "border-destructive bg-destructive/5" : "border-border bg-card"
              }`}
            >
              <b>🙋 Choisir moi-même un compagnon</b>
              <span className="block text-xs text-muted-foreground mt-1">
                Sélectionnez un compagnon disponible dans la liste, triée par distance.
              </span>
            </button>
          </div>
          <Missing ok={okWho} text={autoSearch === false ? "Choisissez un compagnon dans la liste" : "Choisissez une option"} />
          {autoSearch === false && (() => {
            const whenTs = new Date(when).getTime();
            const dateChosen = !Number.isNaN(whenTs);
            const isFree = (c: Companion) => !dateChosen || isCompanionAvailableFor(c, whenTs, durationHours * 60);
            const sorted = [...visibleCompanions].sort((a, b) => a.distanceKm - b.distanceKm);
            const query = companionQuery.trim();
            const visible = query
              ? sorted.filter((c) => matchesCompanionSearch(c, query))
              : !dateChosen || showAllCompanions
                ? sorted
                : sorted.filter(isFree);
            const linkCls = "self-start text-xs font-semibold text-primary underline";
            return (
            <div className="mt-3 flex flex-col gap-2">
              <p className="text-sm font-bold">Choisir un compagnon</p>
              <p className="text-xs text-muted-foreground -mt-1">
                Liste triée par distance et disponibilité uniquement. Les badges et pouces sont purement informatifs.
              </p>
              <div className="relative">
                <input
                  type="search"
                  aria-label="Rechercher un compagnon par prénom ou n° d'inscription"
                  placeholder="Rechercher par prénom ou n° d'inscription"
                  value={companionQuery}
                  onChange={(e) => setCompanionQuery(e.target.value)}
                  className="w-full pl-4 pr-11 py-3 rounded-2xl border-2 border-border bg-card text-base focus:border-primary outline-none"
                />
                {companionQuery && (
                  <button
                    type="button"
                    aria-label="Effacer la recherche"
                    onClick={() => setCompanionQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-muted-foreground"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {query && visible.length === 0 && (
                <p className="text-xs text-muted-foreground">Aucun compagnon ne correspond à « {query} ».</p>
              )}
              {!query && dateChosen && (
                <p className="text-xs font-semibold">
                  {showAllCompanions ? "Tous les compagnons" : "Compagnons disponibles à cette date et cette heure"}
                </p>
              )}
              {!query && dateChosen && !showAllCompanions && visible.length === 0 && (
                <p className="text-xs text-muted-foreground">Aucun compagnon disponible à cette date et cette heure.</p>
              )}
              {visible.map((c) => {
                const free = isFree(c);
                return (
                <button
                  key={c.id}
                  type="button"
                  disabled={!free}
                  onClick={() => { if (free) { setPickedCompanion(c.id); setCompanionUnavailableNotice(false); } }}
                  className={`flex items-center gap-3 rounded-2xl border-2 p-3 text-left ${
                    !free
                      ? "border-border bg-card opacity-50 cursor-not-allowed"
                      : pickedCompanion === c.id
                        ? "border-primary bg-accent"
                        : "border-border bg-card"
                  }`}
                >
                  <img src={c.photo} alt={c.firstName} className="h-12 w-12 rounded-full object-cover" />
                  <span className="min-w-0">
                    <span className="block text-base font-bold">{companionFullLabel(c)}</span>
                    {free ? (
                      <span className="block text-xs text-muted-foreground mt-0.5">
                        {experienceBadge(c.missions).emoji} {experienceBadge(c.missions).label} · 👍 {c.thumbs} ·{" "}
                        {c.distanceKm} km
                      </span>
                    ) : (
                      <span className="block text-base font-bold text-destructive mt-0.5">
                        {cachedRestConflict(c.id, whenTs) ? "Jour de repos prévu à votre contrat" : "Indisponible à cette date/heure"}
                      </span>
                    )}
                  </span>
                </button>
                );
              })}
              {!query && dateChosen && (
                <button type="button" className={linkCls} onClick={() => setShowAllCompanions((v) => !v)}>
                  {showAllCompanions ? "Voir seulement les disponibles" : "Voir tous les compagnons"}
                </button>
              )}
              <p className="text-xs text-muted-foreground">
                Sans réponse du compagnon choisi sous 4 h (ou 8 h si le rendez-vous est à plus de 48 h), nous vous
                proposerons un autre compagnon ou une recherche automatique.
              </p>
            </div>
            );
          })()}
        </div>
      )}

      <div>
        <label className="block text-lg font-bold mb-2">Adresse</label>
        <div className="space-y-3">
          <div>
            <label htmlFor="booking-street" className="block text-sm font-semibold mb-1">Numéro et rue</label>
            <input id="booking-street" value={addressParts.street} maxLength={150} onChange={(e) => setAddressParts((prev) => ({ ...prev, street: e.target.value }))} placeholder="12 rue des Lilas" className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okStreet)} />
            <Missing ok={okStreet} text="Indiquez le numéro et la rue (ex. 12 rue des Lilas)." />
          </div>
          <div>
            <label htmlFor="booking-postal" className="block text-sm font-semibold mb-1">Code postal</label>
            <input id="booking-postal" inputMode="numeric" autoComplete="postal-code" value={addressParts.postalCode} maxLength={5} onChange={(e) => setAddressParts((prev) => ({ ...prev, postalCode: e.target.value }))} placeholder="75014" className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okPostalCode)} />
            <Missing ok={okPostalCode} text="Indiquez un code postal à 5 chiffres." />
          </div>
          <div>
            <label htmlFor="booking-city" className="block text-sm font-semibold mb-1">Ville</label>
            <input id="booking-city" autoComplete="address-level2" value={addressParts.city} maxLength={100} onChange={(e) => setAddressParts((prev) => ({ ...prev, city: e.target.value }))} placeholder="Paris" className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okCity)} />
            <Missing ok={okCity} text="Indiquez la ville." />
          </div>
        </div>
      </div>
      <div>
        <label className="block text-lg font-bold mb-2">Téléphone</label>
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="06 12 34 56 78"
          className={"w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" + errCls(okPhone)}
        />
        <Missing ok={okPhone} text="Champ obligatoire" />
      </div>
      <div>
        <label className="block text-lg font-bold mb-2">Informations complémentaires</label>
        <textarea
          value={extraInfo}
          onChange={(e) => setExtraInfo(e.target.value)}
          rows={3}
          placeholder="Ex. code d'entrée 1234A, 2e étage, sonner à gauche…"
          className="w-full px-4 py-3 rounded-2xl border-2 border-border bg-card text-base focus:border-primary outline-none"
        />
      </div>
      {isOutdoor && (
        <label className={"flex items-start gap-3 rounded-2xl border-2 border-warning bg-warning/10 p-4 text-sm" + errCls(okContinuity)}>
          <input
            type="checkbox"
            checked={continuity}
            onChange={(e) => setContinuity(e.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>
            Je certifie que cette course, ce retrait de colis ou ce passage en pharmacie s'inscrit dans la
            <b> continuité de l'aide à domicile</b> qui m'est apportée, et ne constitue pas une prestation de
            livraison autonome (à défaut, risque de requalification en service de livraison).
          </span>
        </label>
      )}
      {isOutdoor && <Missing ok={okContinuity} text="Certification obligatoire" />}
      {((mode === "scheduled" && !!pickedCompanion) || (contractFlow && (mode === "asap" || autoSearch === true))) && (
        <div className="rounded-2xl border-2 border-dashed border-border p-3 text-left">
          <p className="text-xs font-bold">🧪 Simulation d'historique (test)</p>
          <p className="text-[11px] text-muted-foreground mt-1">
            Injecte des missions fictives déjà réalisées avec ce compagnon pour tester le contrôle de conformité.
          </p>
          <label className="block text-xs font-semibold mt-3">Compagnon simulé</label>
          <select
            value={simTarget}
            onChange={(e) => setSimCompanion(e.target.value)}
            className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
          >
            <option value="all">Tous les compagnons</option>
            {visibleCompanions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.firstName}
              </option>
            ))}
          </select>
          <label className="block text-xs font-semibold mt-3">
            Semaines consécutives déjà réalisées : {simWeeks}
          </label>
          <input
            type="range"
            min={0}
            max={6}
            value={simWeeks}
            onChange={(e) => setSimWeeks(Number(e.target.value))}
            className="w-full"
          />
          <label className="block text-xs font-semibold mt-2">
            Heures déjà réalisées cette semaine : {simHours} h
          </label>
          <input
            type="range"
            min={0}
            max={12}
            value={simHours}
            onChange={(e) => setSimHours(Number(e.target.value))}
            className="w-full"
          />
          <label className="flex items-center justify-between gap-3 text-xs font-semibold mt-3">
            <span>Contrat en vigueur avec ce compagnon (simulation)</span>
            <Switch checked={simInForce} onCheckedChange={setSimInForce} aria-label="Contrat en vigueur avec ce compagnon (simulation)" />
          </label>
        </div>
      )}
      <div className="flex-1" />
      {submitError && (
        <p ref={submitErrorRef} role="alert" className="my-2 scroll-mt-24 text-sm font-semibold text-destructive text-center">
          {submitError === "salary"
            ? hourlyNetError(salaireNetHoraire, need)
            : submitError === "form"
            ? "Un champ est incomplet ou une case n'est pas cochée : vérifiez les éléments signalés en rouge."
            : submitError === "when"
              ? "Le créneau choisi n'est pas possible : un rendez-vous se réserve au moins 24 h à l'avance."
              : `Le créneau choisi n'est pas possible : nos missions se déroulent entre ${MISSION_START_LABEL} et ${MISSION_END_LABEL}.`}
        </p>
      )}
      <button
        type="submit"
        className="btn-huge bg-primary text-primary-foreground disabled:opacity-50"
      >
        {mode === "asap" ? "Lancer la recherche" : "Valider la réservation"}
      </button>
      {shortNotice && (
        <div className="fixed inset-0 z-50 bg-foreground/40 flex items-center justify-center p-4">
          <div className="w-full max-w-[440px]">
            <ContractShortNoticeInfo
              state={shortNotice}
              onContinue={() => { const state = shortNotice; setShortNotice(null); if (state === "threshold_reached") { const { check } = evaluatePair(pickedCompanion); setComplianceCheck(check); } else createAndGo(); }}
              onEditDate={() => setShortNotice(null)}
              onOtherCompanion={() => { setShortNotice(null); setPickedCompanion(""); }}
            />
          </div>
        </div>
      )}
      {complianceCheck && (
        <CesuRecurrenceModal
          companionId={pickedCompanion}
          companionName={COMPANIONS.find((c) => c.id === pickedCompanion)?.firstName ?? "ce compagnon"}
          check={complianceCheck}
          onClose={() => setComplianceCheck(null)}
          onContinue={() => {
            setComplianceCheck(null);
            if (contractFlow) setShowContractQ(true);
            else createAndGo();
          }}
          onSwitchCompanion={(id) => {
            setPickedCompanion(id);
            setCompanionUnavailableNotice(false);
            // Le nouveau compagnon est évalué sur l'historique déjà injecté.
            const next = evaluatePair(id);
            if (next.state === "threshold_reached") {
              setComplianceCheck(next.check);
            } else {
              setComplianceCheck(null);
              createAndGo(id);
            }
          }}
        />
      )}
    </form>
  );
}


const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;
const canFreeCancel = (scheduledAt?: number | null) =>
  !!scheduledAt && scheduledAt - Date.now() > CANCEL_WINDOW_MS;

const DEFAULT_DURATION_MIN = 60;

// Disponibilité réelle d'un compagnon selon ses indisponibilités récurrentes.
function isCompanionAvailableFor(
  companion: Companion,
  startTs: number,
  durationMinutes: number = DEFAULT_DURATION_MIN,
): boolean {
  if (cachedRestConflict(companion.id, startTs)) return false;
  const d = new Date(startTs);
  const day = d.getDay();
  const startMin = d.getHours() * 60 + d.getMinutes();
  const endMin = startMin + durationMinutes;

  return !(companion.unavailabilitySlots ?? []).some((sl) => {
    if (sl.day !== day) return false;
    const [sh, sm] = sl.start.split(":").map(Number);
    const [eh, em] = sl.end.split(":").map(Number);
    const unavailStart = sh * 60 + sm;
    const unavailEnd = eh * 60 + em;
    return Math.max(startMin, unavailStart) < Math.min(endMin, unavailEnd);
  });
}


const FAMILY_CANCEL_REASONS = [
  "Je n'ai plus besoin de cette prestation",
  "Mon emploi du temps a changé",
  "J'ai trouvé une autre solution",
  "Contretemps / imprévu personnel",
  "Autre raison",
];

// Masque le numéro de rue : "12 rue des Lilas, 75014 Paris" -> "rue des Lilas, 75014 Paris"
function maskAddress(address: string) {
  const [street, ...rest] = address.split(",");
  const masked = street.replace(/^\s*\d+\s*(bis|ter|quater)?\s*/i, "").trim();
  return [masked, ...rest.map((r) => r.trim())].filter(Boolean).join(", ");
}

function toLocalInput(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Bloc unique : modifier OU annuler un rendez-vous (fenêtre de 24 h).
function ScheduleManageBlock({ request, paid }: { request: Request; paid: boolean }) {
  if (isMissionStarted(request))
    return (
      <div className="rounded-2xl border-2 border-border bg-card p-4 text-sm text-left">
        Cette mission a commencé : elle ne peut plus être modifiée ni annulée. En cas de problème, utilisez le bouton
        « Signaler un incident » plus haut sur cette page.
      </div>
    );
  if (request.status === "cancelled") return null;
  return <ScheduleManageBlockInner request={request} paid={paid} />;
}
function ScheduleManageBlockInner({ request, paid }: { request: Request; paid: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState("");
  const [otherDetail, setOtherDetail] = useState("");
  const [editing, setEditing] = useState(false);
  const [reschedule, setReschedule] = useState<"idle" | "checking" | "refused" | "hours" | "confirmed">("idle");
  const [newWhen, setNewWhen] = useState<string>(() =>
    request.scheduledAt ? toLocalInput(request.scheduledAt) : "",
  );
  const free = canFreeCancel(request.scheduledAt);
  // Disponibilité réelle sur le nouveau créneau (pas de créneau à moins de 24 h).
  const slotAvailable = (ts: number) => {
    if (Number.isNaN(ts)) return false;
    if (ts - Date.now() <= CANCEL_WINDOW_MS) return false;
    const durationMin = requestDurationMin(request);
    if (request.student) return isCompanionAvailableFor(request.student, ts, durationMin);
    return COMPANIONS.some((c) => isCompanionVisible(c.id) && isCompanionAvailableFor(c, ts, durationMin));
  };
  return (
    <div className="w-full text-left">
      <p className="text-sm font-bold">Gérer mon rendez-vous</p>
      {editing ? (
        <div className="flex flex-col gap-2 mt-2 rounded-2xl border-2 border-border bg-card p-4">
          <p className="text-sm font-bold">✏️ Nouveau créneau</p>
          <input
            type="datetime-local"
            value={newWhen}
            onChange={(e) => { setNewWhen(e.target.value); setReschedule("idle"); }}
            disabled={reschedule === "checking"}
            className="block w-full min-w-0 min-h-[52px] appearance-none px-4 py-3 rounded-2xl border-2 border-border bg-card text-base focus:border-primary outline-none"
          />
          {reschedule === "checking" && (
            <p className="text-sm font-semibold text-primary">🔎 Recherche d'un compagnon disponible sur ce créneau…</p>
          )}
          {reschedule === "refused" && (
            <div className="rounded-2xl border-2 border-destructive/50 bg-destructive/10 p-3">
              <p className="text-sm font-bold text-destructive">Modification refusée</p>
              <p className="text-sm text-muted-foreground mt-1">
                Aucun compagnon n'est disponible sur ce nouveau créneau. Votre rendez-vous initial est maintenu.
                Essayez un autre horaire (à plus de 24 h).
              </p>
            </div>
          )}
          {reschedule === "hours" && (
            <p className="text-sm font-semibold text-destructive text-center">
              Ce créneau n'est pas possible : nos missions se déroulent entre {MISSION_START_LABEL} et {MISSION_END_LABEL}.
            </p>
          )}
          {reschedule === "confirmed" && (
            <p className="text-sm font-bold text-success">
              ✅ Modification acceptée : un compagnon est disponible sur ce créneau.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => { setEditing(false); setReschedule("idle"); }}
              className="py-3 rounded-2xl border-2 border-border bg-card font-bold text-sm"
            >
              Revenir
            </button>
            <button
              type="button"
              disabled={reschedule === "checking"}
              onClick={() => {
                const ts = new Date(newWhen).getTime();
                if (Number.isNaN(ts)) return;
                const d = new Date(ts);
                const startMin = d.getHours() * 60 + d.getMinutes();
                if (
                  startMin < MISSION_START_LIMIT_MIN ||
                  startMin + requestDurationMin(request) > MISSION_END_LIMIT_MIN
                ) {
                  setReschedule("hours");
                  return;
                }
                setReschedule("checking");
                setTimeout(() => {
                  if (slotAvailable(ts)) {
                    store.updateRequest(request.id, { scheduledAt: ts });
                    setReschedule("confirmed");
                    setTimeout(() => { setEditing(false); setReschedule("idle"); }, 1400);
                  } else {
                    setReschedule("refused");
                  }
                }, 1500);
              }}
              className="py-3 rounded-2xl bg-primary text-primary-foreground font-bold text-sm disabled:opacity-60"
            >
              {reschedule === "checking" ? "Vérification…" : "Vérifier & enregistrer"}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            La modification n'est validée que si un compagnon est disponible sur le nouveau créneau.
          </p>
        </div>
      ) : confirm ? (
        <div
          className={`rounded-2xl border-2 p-4 mt-2 ${free ? "border-border bg-card" : "border-destructive/50 bg-destructive/10"}`}
        >
          <p className="text-sm font-bold">{free ? "Annulation gratuite" : "Annulation tardive"}</p>
          <p className="text-sm text-muted-foreground mt-1">
            {free
              ? "Vous annulez plus de 24h avant le rendez-vous : aucun frais ne vous sera prélevé."
              : `Il reste moins de 24 h avant le rendez-vous. Après l'annulation, vous pourrez demander un remboursement de ${formatPrice(5)} € (${formatPrice(1)} € de frais d'opération retenus).`}
          </p>
          <label className="block text-xs font-semibold mt-3">Motif de l'annulation</label>
          <select
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value !== "Autre raison") setOtherDetail("");
            }}
            className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
          >
            <option value="">Sélectionnez un motif</option>
            {FAMILY_CANCEL_REASONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          {reason === "Autre raison" && (
            <div className="mt-2">
              <p className="text-xs text-muted-foreground">
                ⚠️ Ce texte sera visible par le compagnon. Restez factuel.
              </p>
              <textarea
                value={otherDetail}
                onChange={(e) => setOtherDetail(e.target.value.slice(0, 150))}
                maxLength={150}
                rows={2}
                placeholder="Précisez en quelques mots (150 caractères max)"
                className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
              />
              <p className="text-[11px] text-muted-foreground text-right mt-0.5">{otherDetail.length}/150</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 mt-3">
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="py-3 rounded-2xl border-2 border-border bg-card font-bold text-sm"
            >
              Revenir
            </button>
            <button
              type="button"
              disabled={!reason || (reason === "Autre raison" && !otherDetail.trim())}
              onClick={() => {
                const finalReason = reason === "Autre raison" && otherDetail.trim() ? otherDetail.trim() : reason;
                // Prise de RDV : si le débit des frais de service n'a pas encore eu lieu,
                // la ligne de paiement est neutralisée (aucun prélèvement à venir).
                void cancelDeferredChargeIfPending(request.id);
                store.cancelRequest(request.id, free, finalReason);
              }}
              className="py-3 rounded-2xl bg-destructive text-destructive-foreground font-bold text-sm disabled:opacity-50"
            >
              Confirmer l'annulation
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 mt-2">
          <button
            type="button"
            disabled={!free}
            onClick={() => { setNewWhen(request.scheduledAt ? toLocalInput(request.scheduledAt) : ""); setEditing(true); }}
            className="py-4 rounded-2xl border-2 border-primary text-primary font-bold text-sm disabled:opacity-40"
          >
            ✏️ Modifier le RDV
          </button>
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="py-4 rounded-2xl border-2 border-destructive text-destructive font-bold text-sm"
          >
            🗑️ Annuler le RDV
          </button>
        </div>
      )}
      {!free && !editing && (
        <p className="text-xs text-muted-foreground mt-2">
          ⏳ Moins de 24 h avant le rendez-vous : la modification n'est plus possible.
        </p>
      )}
      <p className="text-xs text-muted-foreground mt-2">
        Modification et annulation gratuites jusqu'à 24 h avant le rendez-vous, sous réserve qu'un compagnon soit
        disponible sur le nouveau créneau. Annulation à moins de 24 h avant la mission : vous pouvez demander un
        remboursement de 5,00 € (1,00 € de frais d'opération retenu).
      </p>
    </div>
  );
}

const LATE_REFUND_AMOUNT = 5;
const LATE_REFUND_FEE = 1;

// Annulation à moins de 24 h (Prise de RDV) : remboursement partiel sur demande.
// Simulation : aucun appel Stripe réel (remboursement de 5,00 € sur 6,00 €).
function LateRefundRequest({ request }: { request: Request }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refundStatus, setRefundStatus] = useState<string | null>(null);
  const callRefund = useServerFn(requestLateRefund);
  const fetchState = useServerFn(getRefundState);

  useEffect(() => {
    let alive = true;
    fetchState({ data: { requestId: request.id } })
      .then((row) => { if (alive && row) setRefundStatus(row.refund_status); })
      .catch(() => {});
    return () => { alive = false; };
  }, [request.id, fetchState]);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      await callRefund({ data: { requestId: request.id, reason: reason.trim() } });
      setRefundStatus("rembourse");
      store.updateRequest(request.id, { refundAmount: LATE_REFUND_AMOUNT, refundReason: reason.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Le remboursement n'a pas pu être effectué.");
    } finally {
      setLoading(false);
    }
  };

  if (refundStatus === "rembourse" || refundStatus === "demande")
    return (
      <div className="w-full rounded-2xl border-2 border-success bg-success/10 p-4 text-left">
        <p className="text-sm font-bold text-success">
          {refundStatus === "rembourse"
            ? `✅ Remboursement de ${formatPrice(LATE_REFUND_AMOUNT)} € effectué`
            : "⏳ Remboursement en cours de traitement"}
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          {formatPrice(LATE_REFUND_FEE)} € de frais d'opération retenu.
        </p>
      </div>
    );
  if (refundStatus === "echec")
    return (
      <div className="w-full rounded-2xl border-2 border-destructive bg-destructive/10 p-4 text-left">
        <p className="text-sm font-bold text-destructive">Le remboursement a échoué. Contactez Solélia.</p>
      </div>
    );
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full py-4 rounded-2xl border-2 border-primary text-primary font-bold"
      >
        Demander un remboursement
      </button>
    );
  return (
    <div className="w-full rounded-2xl border-2 border-border bg-card p-4 text-left">
      <p className="text-sm font-bold">Demande de remboursement</p>
      <p className="text-sm text-muted-foreground mt-1">
        Un montant de {formatPrice(LATE_REFUND_FEE)} € correspondant aux frais de l'opération sera retenu — vous
        serez remboursé de {formatPrice(LATE_REFUND_AMOUNT)} € sur les {formatPrice(SERVICE_FEE)} € réglés.
      </p>
      <label className="block text-xs font-semibold mt-3">Motif de l'annulation (obligatoire)</label>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value.slice(0, 300))}
        rows={3}
        maxLength={300}
        placeholder="Expliquez brièvement la raison de votre annulation"
        className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
      />
      {error && <p className="text-xs font-semibold text-destructive mt-2">{error}</p>}
      <div className="grid grid-cols-2 gap-2 mt-3">
        <button
          type="button"
          disabled={loading}
          onClick={() => setOpen(false)}
          className="py-3 rounded-2xl border-2 border-border bg-card font-bold text-sm"
        >
          Revenir
        </button>
        <button
          type="button"
          disabled={!reason.trim() || loading}
          onClick={submit}
          className="py-3 rounded-2xl bg-primary text-primary-foreground font-bold text-sm disabled:opacity-50"
        >
          {loading ? "Remboursement…" : "Valider"}
        </button>
      </div>
    </div>
  );
}



const SOS_TIMEOUT_MS = 20 * 60 * 1000; // 20 min sans réponse sur un besoin rapide
const SCHEDULED_SOON_TIMEOUT_MS = 4 * 60 * 60 * 1000; // rendez-vous à moins de 48 h
const SCHEDULED_LATER_TIMEOUT_MS = 8 * 60 * 60 * 1000; // rendez-vous à plus de 48 h

// Délai de réponse attendu : 20 min en besoin rapide, 4 h ou 8 h en rendez-vous
// selon que l'échéance est à moins ou plus de 48 h.
function responseTimeoutMs(request: Request) {
  if (!request.scheduledAt) return SOS_TIMEOUT_MS;
  return request.scheduledAt - Date.now() < 48 * 60 * 60 * 1000
    ? SCHEDULED_SOON_TIMEOUT_MS
    : SCHEDULED_LATER_TIMEOUT_MS;
}

function CompanionContactButtons({ request }: { request: Request }) {
  return (
    <div className="grid grid-cols-2 gap-2 w-full">
      <a
        href={`tel:${request.phone}`}
        className="py-4 rounded-2xl bg-success text-success-foreground font-bold text-center"
      >
        📞 Appeler le compagnon
      </a>
      <a
        href={`sms:${request.phone}`}
        className="py-4 rounded-2xl border-2 border-success text-success font-bold text-center"
      >
        💬 Envoyer un SMS
      </a>
    </div>
  );
}

function isReservedFamilyMission(r: Request) {
  return (
    !r.demo &&
    !r.id.startsWith("sim-") &&
    r.status === "accepted" &&
    !!r.paid &&
    r.completion !== "validated" &&
    r.completion !== "auto_validated" &&
    r.completion !== "problem"
  );
}

function ReservedMissionCard({ request, defaultOpen }: { request: Request; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const when = request.scheduledAt
    ? new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(request.scheduledAt))
    : "Dès que possible";
  return (
    <div className="w-full rounded-2xl border-2 border-border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 p-4 text-left">
        {request.student?.photo ? (
          <img src={request.student.photo} alt={request.student.firstName} className="h-12 w-12 shrink-0 rounded-full object-cover" />
        ) : (
          <div className="h-12 w-12 shrink-0 rounded-full grid place-items-center bg-accent text-primary font-bold">
            {(request.student?.firstName ?? "?").charAt(0).toLocaleUpperCase("fr-FR")}
          </div>
        )}
        <span className="min-w-0 flex-1">
          <span className="block font-bold">{request.student?.firstName}</span>
          <span className="block text-sm">{request.need}</span>
          <span className="block text-sm text-muted-foreground">{when}</span>
        </span>
        <ChevronDown aria-hidden="true" className={`shrink-0 text-primary transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-4 pb-4">
          <ReservationSummaryPanel request={request} serviceFee={SERVICE_FEE} hourlyRate={request.salaryNetHourly} />
          <CompanionContactButtons request={request} />
          {!!request.scheduledAt && <ScheduleManageBlock request={request} paid />}
          <MissionClosureBlock request={request} role="family" />
        </div>
      )}
    </div>
  );
}

function FamilyReservedMissions({ missions, awaiting, onModify, onBack, menu }: { missions: Request[]; awaiting: Request[]; onModify: (request: Request) => void; onBack: () => void; menu: React.ReactNode }) {
  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-4 text-base">
      <div className="w-full flex items-center justify-between gap-3">
        {menu}
        <button onClick={onBack} className="rounded-xl border-2 border-border bg-card px-4 py-2 font-bold">
          ← Retour
        </button>
      </div>
      <h2 className="text-2xl font-black">📅 Mes missions réservées</h2>
      {awaiting.map((r) => <div key={r.id} className="rounded-2xl border-2 border-border bg-card p-4 space-y-3"><p className="font-bold">{r.need} · En attente de la réponse du compagnon</p><p>{formatMissionRange(r)}</p><ContractWithdrawalActions contractId={r.contractId!} onModify={onModify} /></div>)}
      {missions.length === 0 && awaiting.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">Vous n'avez aucune mission réservée pour le moment.</p>
      ) : (
        missions.map((r) => <ReservedMissionCard key={r.id} request={r} defaultOpen={missions.length === 1} />)
      )}
    </div>
  );
}

function FamilyWait({
  request,
  simulateNoAnswer,
  onSimulateNoAnswer,
  onEditRequest,
  onEditWithdrawn,
  onDone,
}: {
  request: Request | undefined;
  simulateNoAnswer: boolean;
  onSimulateNoAnswer: (v: boolean) => void;
  onEditRequest: (req?: Request, opts?: { pickCompanion?: boolean }) => void;
  onEditWithdrawn: (request: Request) => void;
  onDone: () => void;
}) {
  const [paid, setPaid] = useState(() => !!request?.paid);
  const visibleCompanions = useVisibleCompanions(COMPANIONS);
  const [contractOk, setContractOk] = useState(() => !!request?.contractId);
  const [showContractQ, setShowContractQ] = useState(false);
  const { session: waitSession } = useSession();
  const contractFlow = useAppSetting("contract_flow_enabled", false).data === true;
  const dbInForce = useContractsInForce(contractFlow ? waitSession?.user.id : undefined).data;
  useSimulatedInForce();
  const [showPay, setShowPay] = useState(false);
  const [restartedAt, setRestartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [refusing, setRefusing] = useState(false);
  const [refuseReason, setRefuseReason] = useState<"" | "late" | "other">("");
  const [refuseText, setRefuseText] = useState("");
  const [refusedBanner, setRefusedBanner] = useState(false);

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  // Après paiement confirmé : le retour arrière du navigateur ramène à l'accueil,
  // jamais sur le formulaire ou l'écran de paiement.
  useEffect(() => {
    if (!paid) return;
    window.history.pushState({ soleliaPaid: true }, "");
    const onPop = () => onDone();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [paid]);

  // Suivi du contrat lié : statut relu régulièrement, expiration des contrats dépassés.
  const contractStatus = useContractStatus(request?.contractId).data;
  const expireContracts = useServerFn(expireOverdueContracts);
  const simulateAnswer = useServerFn(simulateCompanionAnswer);
  const waitQc = useQueryClient();
  useEffect(() => {
    void expireContracts().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const contractStatusValue = contractStatus?.status;
  useEffect(() => {
    if (!request?.contractId || !contractStatus) return;
    if (contractStatusValue === "refused" || contractStatusValue === "expired") {
      store.releaseContractRequest(request.id, contractStatus.companion_ref, contractStatusValue, contractStatusValue !== "expired");
      void waitQc.invalidateQueries({ queryKey: ["contract-status", request.contractId] });
    }
    if (contractStatusValue === "withdrawn" && request.status !== "cancelled") store.withdrawContractRequest(request.contractId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.contractId, contractStatusValue]);
  // Avant la réponse du compagnon, le particulier peut retirer ou modifier sa demande.
  const awaitingCompanion = !!request?.contractId && contractStatusValue === "awaiting_companion";
  const demoContractCompanion =
    awaitingCompanion && contractFlow && !!contractStatus && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(contractStatus.companion_ref);

  const simulateCompanion = async (action: "accept" | "refuse" | "timeout") => {
    if (!request?.contractId || !contractStatus) return;
    const r = await simulateAnswer({ data: { contractId: request.contractId, action } });
    if (!r.ok) return;
    if (action === "accept") {
      if (r.emailText) {
        for (const to of [r.employerEmail, "demo@example.fr"]) {
          sendSimulatedEmail("contract_signed_both", to, { contractId: request.contractId, hash: r.finalHash, contractText: r.emailText });
        }
      }
      store.acceptRequestBy(request.id, contractStatus.companion_ref);
    } else {
      store.releaseContractRequest(request.id, contractStatus.companion_ref, action === "refuse" ? "refused" : "expired");
    }
    void waitQc.invalidateQueries({ queryKey: ["contract-status", request.contractId] });
  };

  if (!request) return null;
  if (request.status === "cancelled" && request.cancelReason === "Retiré par le particulier") {
    return <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center text-base"><p className="text-2xl font-black">Demande retirée</p><p>Votre demande a été retirée, sans frais.</p><Button onClick={onDone}>Retour à l'accueil</Button></div>;
  }
  if (request.status === "cancelled" && request.cancelledBy === "system") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="text-6xl">🕐</div>
        <p className="text-2xl font-black">Mission annulée</p>
        <p className="text-base text-muted-foreground">
          {request.cancelCode === "out_of_hours"
            ? `Avec la durée choisie (${request.durationHours ?? 1} h), la mission se terminerait après 21 h 00, ce qui dépasse les heures autorisées par Solélia Accompagnement.`
            : "Vous n'avez pas répondu dans les 5 minutes qui suivent l'acceptation du compagnon. Pendant ce temps, il ne pouvait pas accepter d'autre mission, votre demande a donc été annulée. Vous pouvez réserver une nouvelle mission."}
        </p>
        {request.cancelCode === "out_of_hours" && (
          <p className="text-sm font-semibold">En cas d'urgence vitale, composez le 15 (SAMU).</p>
        )}
        <button onClick={onDone} className="btn-huge bg-primary text-primary-foreground w-full">
          Retour à l'accueil
        </button>
      </div>
    );
  }
  if (request.status === "cancelled") {
    const paidAlready = paid || request.paid;
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="text-6xl">🗑️</div>
        <p className="text-2xl font-black">{paidAlready ? "Rendez-vous annulé" : "Demande annulée"}</p>
        <p className="text-base text-muted-foreground">
          {paidAlready
            ? request.refunded
              ? "Vous annulez plus de 24h avant le rendez-vous : aucun frais ne vous sera prélevé."
              : request.scheduledAt
                ? "Annulation à moins de 24 h : les frais de service ont été réglés. Vous pouvez demander un remboursement de 5,00 € (1,00 € de frais d'opération retenu)."
                : "Annulation à moins de 24 h : les frais de service ont été réglés."
            : "Demande en cours annulée. Vous pouvez maintenant modifier vos critères et relancer la recherche."}
        </p>
        {paidAlready && !request.refunded && !!request.scheduledAt && <LateRefundRequest request={request} />}
        {!paidAlready && (
          <button
            onClick={() => { store.discardRequest(request.id); onEditRequest(request); }}
            className="btn-huge bg-primary text-primary-foreground w-full"
          >
            Faire une nouvelle demande
          </button>
        )}
        <button
          onClick={onDone}
          className={
            paidAlready
              ? "btn-huge bg-primary text-primary-foreground w-full"
              : "py-4 rounded-2xl border-2 border-border bg-card font-bold w-full"
          }
        >
          Retour à l'accueil
        </button>
      </div>
    );
  }
  const accepted = request.status === "accepted" && request.student;

  const hours = request?.durationHours ?? 1;

  // Contrôle de conformité (contrat de travail écrit) au moment de l'acceptation.
  const pairInForce =
    contractFlow && !!request.student &&
    getPairState({
      companionId: request.student.id,
      bookingTs: request.scheduledAt ?? request.createdAt,
      durationHours: hours,
      requests: store.getState().requests.filter((r) => r.id !== request.id),
      inForceRefs: getInForceRefs(dbInForce),
    }) === "in_force";
  const rawCheck =
    accepted && request.student && !request.acknowledged && !contractOk && !pairInForce
      ? checkContractRequirement(
          request.student.id,
          request.scheduledAt ?? request.createdAt,
          hours,
          store.getState().requests.filter((r) => r.id !== request.id),
        )
      : null;
  const complianceCheck = rawCheck?.requiresContract ? rawCheck : null;

  // Prise de RDV à plus de 24 h : enregistrement de carte, aucun débit aujourd'hui.
  const deferred = isDeferredCharge(request.scheduledAt);
  const chargeAt = request.scheduledAt ? request.scheduledAt - DEFERRED_CHARGE_WINDOW_MS : null;

  if (accepted && showPay && !paid) {
    return (
      <PaymentScreen
        request={request}
        companion={request.student!}
        hours={hours}
        need={request.need}
        childAges={request.childAges}
        deferred={deferred}
        chargeAt={chargeAt}
        onDone={(salaireNetHoraire) => {
          if (!isValidHourlyNet(salaireNetHoraire, request.need)) return false;
          addOrderToAccount({
            id: request.id,
            date: Date.now(),
            need: request.need,
            address: request.address,
            hours,
            serviceFee: SERVICE_FEE,
            salaireNetHoraire,
            cesuActive: request.student!.cesuActive,
            studentName: request.student!.firstName,
          });
          if (deferred && chargeAt) {
            void recordDeferredCharge(request.id, chargeAt, request.student!.id, request.scheduledAt ?? null);
            store.updateRequest(request.id, { paid: true, salaryNetHourly: salaireNetHoraire, deferredCharge: true, scheduledChargeAt: chargeAt });
          } else {
            if (request.scheduledAt) void recordImmediateCharge(request.id, request.scheduledAt, request.student!.id);
            store.updateRequest(request.id, { paid: true, salaryNetHourly: salaireNetHoraire, deferredCharge: false });
          }
          setPaid(true);
          setShowPay(false);
          return true;
        }}
        onBack={() => setShowPay(false)}
      />
    );
  }

  const isSos = !request.scheduledAt;
  const preferred = request.preferredCompanionId
    ? COMPANIONS.find((c) => c.id === request.preferredCompanionId)
    : undefined;
  const startedAt = restartedAt ?? request.createdAt;
  const waited = now - startedAt;
  const limit = responseTimeoutMs(request);
  const limitLabel = !request.scheduledAt ? "20 min" : limit === SCHEDULED_SOON_TIMEOUT_MS ? "4 h" : "8 h";
  const timedOut = !accepted && (simulateNoAnswer || waited > limit);
  const nearbyCount = visibleCompanions.filter((c) => c.distanceKm <= c.radiusKm).length;
  // Compte à rebours de réponse du particulier (Besoin rapidement, hors missions de test).
  const responseLeftMs =
    accepted && !request.acknowledged && !request.demo && !request.scheduledAt && request.acceptedAt != null
      ? Math.max(0, request.acceptedAt + FAMILY_RESPONSE_DELAY_MS - now)
      : null;
  const responseLeftLabel =
    responseLeftMs != null
      ? `${String(Math.floor(responseLeftMs / 60000)).padStart(2, "0")}:${String(Math.floor((responseLeftMs % 60000) / 1000)).padStart(2, "0")}`
      : null;
  const confirmRefuse = () => {
    const reason = refuseReason === "late" ? "Heure d'arrivée trop tardive" : refuseText.trim();
    if (!reason) return;
    store.refuseCompanion(request.id, reason);
    setRefusing(false);
    setRefuseReason("");
    setRefuseText("");
    setRefusedBanner(true);
    setRestartedAt(Date.now());
  };

  const relaunch = () => {
    onSimulateNoAnswer(false);
    setRestartedAt(Date.now());
  };

  if (!accepted && contractFlow && request.contractChoiceRequired && request.status === "searching") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="w-full rounded-2xl border-2 border-primary bg-accent p-5 text-left">
          <p className="text-lg font-black">Choisissez vous-même votre compagnon</p>
          <p className="text-sm text-muted-foreground mt-2">
            Pour cette mission, la recherche automatique ne peut pas vous proposer de compagnon : ceux qui sont
            disponibles interviennent déjà régulièrement chez vous. Pour continuer, choisissez vous-même votre
            compagnon en Prise de RDV.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { store.discardRequest(request.id); onEditRequest(request, { pickCompanion: true }); }}
          className="btn-huge bg-primary text-primary-foreground w-full"
        >
          📅 Choisir mon compagnon
        </button>
        <button
          type="button"
          onClick={() => { store.cancelRequest(request.id, false, "Aucun compagnon proposé par la recherche automatique"); onDone(); }}
          className="py-4 rounded-2xl border-2 border-border bg-card font-bold w-full"
        >
          Retour à l'accueil
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-6 text-center">
      {!accepted ? (
        <>
          {refusedBanner && (
            <div className="w-full rounded-2xl border-2 border-primary bg-accent p-4 text-left">
              <p className="text-sm font-black">🔄 Nous recherchons un autre compagnon.</p>
            </div>
          )}
          {request.contractEndedNotice && (
            <div className="w-full rounded-2xl border-2 border-warning bg-warning/10 p-4 text-left">
              <p className="text-base font-black">{request.contractEndedNotice === "expired" ? "Le compagnon n'a pas répondu dans le délai" : "Ce compagnon n'a pas donné suite."}</p>
              <p className="text-base text-muted-foreground mt-1">
                Vous pouvez choisir un autre compagnon ou modifier votre demande.
              </p>
              <Button className="mt-3 w-full text-base" onClick={() => onEditRequest(request, { pickCompanion: true })}>Choisir un autre compagnon</Button>
            </div>
          )}
          {request.contractId && request.contractAnswerDeadline && (
            <div role="status" className="w-full rounded-2xl border-2 border-primary bg-card p-4 text-left">
              <p className="text-base font-bold">
                Votre signature est enregistrée. Le compagnon a jusqu'à {format(new Date(request.contractAnswerDeadline), "EEEE d MMMM 'à' HH:mm", { locale: fr })} pour accepter la mission et signer le contrat. Il peut aussi refuser.
              </p>
              {awaitingCompanion && <div className="mt-3"><ContractWithdrawalActions contractId={request.contractId} onModify={onEditWithdrawn} /></div>}
            </div>
          )}
          {request.companionCancelNotice && (
            <div className="w-full rounded-2xl border-2 border-warning bg-warning/10 p-4 text-left">
              <p className="text-sm font-black">
                🔔 {request.companionCancelNotice.companionName} a annulé
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                Motif indiqué : « {request.companionCancelNotice.reason} ». Nous recherchons un autre compagnon.
              </p>
              <button
                type="button"
                onClick={() => store.updateRequest(request.id, { companionCancelNotice: null })}
                className="mt-3 py-3 rounded-2xl border-2 border-border bg-card font-bold text-sm w-full"
              >
                J'ai compris
              </button>
            </div>
          )}
          {isSos ? (
            <>
              <div className="relative h-32 w-32">
                <div className="absolute inset-0 rounded-full bg-primary/20 animate-ping" />
                <div className="absolute inset-4 rounded-full bg-primary/40 animate-pulse" />
                <div className="absolute inset-10 rounded-full bg-primary grid place-items-center text-3xl">📡</div>
              </div>
              <div>
                <p className="text-2xl font-bold">Votre demande a été envoyée</p>
                <p className="text-base text-muted-foreground mt-2">
                  {nearbyCount} compagnon(s) disponible(s) dans leur rayon d'intervention ont reçu une notification.
                  Le premier qui accepte verrouille la mission.
                </p>
              </div>
            </>
          ) : preferred ? (
            <>
              <img
                src={preferred.photo}
                alt={preferred.firstName}
                className="h-28 w-28 rounded-full object-cover ring-4 ring-primary/30"
              />
              <div>
                <p className="text-2xl font-bold">Demande envoyée à {preferred.firstName}</p>
                <p className="text-base text-muted-foreground mt-2">
                  Réponse attendue sous {limitLabel}. Sans réponse, nous vous proposerons une alternative.
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="text-6xl">📅</div>
              <div>
                <p className="text-2xl font-bold">Recherche automatique en cours</p>
                <p className="text-base text-muted-foreground mt-2">
                  Votre demande a été envoyée aux compagnons disponibles sur ce créneau. Le premier à accepter valide
                  le rendez-vous.
                </p>
              </div>
            </>
          )}

          <div className="w-full bg-card rounded-2xl p-5 border-2 border-border text-left">
            <p className="text-sm text-muted-foreground">Besoin</p>
            <p className="text-base font-semibold">
              {request.need.includes("/") ? request.need.replace("/", " / ") : request.need}
            </p>
            {!!request.scheduledAt && (
              <>
                <p className="text-sm text-muted-foreground mt-3">Date et heure</p>
                <p className="text-lg font-bold">{formatSchedule(request.scheduledAt)}</p>
              </>
            )}
            <p className="text-sm text-muted-foreground mt-3">
              ⏱️ En attente depuis {Math.max(0, Math.floor(waited / 60000))} min
              {` (délai maximum ${limitLabel})`}
            </p>
          </div>

          {timedOut && (
            <div className="w-full rounded-2xl border-2 border-warning bg-warning/10 p-4 text-left">
              <p className="text-sm font-black">
                {isSos
                  ? "⏰ Aucune réponse après 20 minutes"
                  : `⏰ ${preferred?.firstName ?? "Aucun compagnon"} n'a pas répondu sous ${limitLabel}`}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {isSos
                  ? "Aucun compagnon disponible à proximité n'a accepté votre demande. Vous pouvez relancer l'alerte ou modifier vos critères (besoin, durée, adresse)."
                  : "Choisissez un autre compagnon ou basculez en recherche automatique à proximité."}
              </p>
              <div className="grid grid-cols-1 gap-2 mt-3">
                <button
                  type="button"
                  onClick={relaunch}
                  className="py-4 rounded-2xl bg-primary text-primary-foreground font-bold text-sm"
                >
                  🔁 Relancer la demande
                </button>
                {isSos ? (
                  <button
                    type="button"
                    onClick={() => { store.cancelRequest(request.id, false, "Modification des critères de la demande"); }}
                    className="py-4 rounded-2xl border-2 border-border bg-card font-bold text-sm"
                  >
                    ✏️ Modifier mes critères
                  </button>
                ) : (
                  <>
                    <div className="rounded-2xl border-2 border-border bg-card p-3">
                      <p className="text-xs font-bold mb-2">Autres compagnons disponibles</p>
                      <div className="flex flex-col gap-2">
                        {[...visibleCompanions]
                          .filter(
                            (c) =>
                              c.id !== preferred?.id &&
                              isCompanionAvailableFor(
                                c,
                                request.scheduledAt ?? Date.now(),
                                requestDurationMin(request),
                              ),
                          )
                          .sort((a, b) => a.distanceKm - b.distanceKm)
                          .map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              store.updateRequest(request.id, { preferredCompanionId: c.id, contractChoiceRequired: false });
                              relaunch();
                            }}
                            className="flex items-center gap-3 rounded-xl border-2 border-border p-2 text-left"
                          >
                            <img src={c.photo} alt={c.firstName} className="h-10 w-10 rounded-full object-cover" />
                            <span className="min-w-0">
                              <span className="block text-sm font-bold">{companionFullLabel(c)}</span>
                              <span className="block text-[11px] text-muted-foreground">
                                {experienceBadge(c.missions).emoji} {experienceBadge(c.missions).label} · 👍 {c.thumbs}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        store.updateRequest(request.id, { preferredCompanionId: undefined, autoSearch: true, contractChoiceRequired: false });
                        relaunch();
                      }}
                      className="py-4 rounded-2xl border-2 border-primary text-primary font-bold text-sm"
                    >
                      🔎 Basculer en recherche automatique
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {isSos ? (
            <div className="w-full rounded-2xl border-2 border-border bg-card p-3 text-left">
              <p className="text-sm font-bold">Besoin rapidement</p>
              <p className="text-xs text-muted-foreground mt-1">
                Une demande « Besoin rapidement » ne peut être ni modifiée ni annulée pendant la recherche. Pour un besoin planifiable,
                utilisez « Prendre un rendez-vous ».
              </p>
              <a
                href="mailto:solelia.accompagnement@gmail.com?subject=Emp%C3%AAchement%20grave%20-%20demande%20urgente"
                className="block text-[11px] text-muted-foreground underline mt-2"
              >
                Empêchement grave (urgence, hospitalisation) ? Contactez Solélia
              </a>
            </div>
          ) : (
            <ScheduleManageBlock request={request} paid={false} />
          )}

          {demoContractCompanion && (
            <div className="w-full rounded-2xl border-2 border-dashed border-border bg-card p-4 text-left flex flex-col gap-2">
              <p className="text-sm font-bold">🧪 Test : réponse du compagnon</p>
              <button type="button" onClick={() => void simulateCompanion("accept")} className="py-3 rounded-2xl bg-success text-success-foreground font-bold text-sm">
                Il accepte et signe
              </button>
              <button type="button" onClick={() => void simulateCompanion("refuse")} className="py-3 rounded-2xl border-2 border-border bg-background font-bold text-sm">
                Il refuse
              </button>
              <button type="button" onClick={() => void simulateCompanion("timeout")} className="py-3 rounded-2xl border-2 border-border bg-background font-bold text-sm">
                Il ne répond pas (délai dépassé)
              </button>
            </div>
          )}
          {!timedOut && !awaitingCompanion && (
            <button
              type="button"
              onClick={() => onSimulateNoAnswer(true)}
              className="text-xs underline text-muted-foreground"
            >
              🧪 Simuler l'absence de réponse ({limitLabel})
            </button>
          )}
          {!awaitingCompanion && (
            <button
              type="button"
              onClick={() => onEditRequest()}
              className="py-4 rounded-2xl border-2 border-primary text-primary font-bold text-sm w-full"
            >
              ← Modifier ma demande
            </button>
          )}
          <button onClick={onDone} className="text-base text-muted-foreground underline">
            Retour à l'accueil
          </button>
        </>
      ) : (
        <>
          <p className="text-lg font-bold text-success">
            {!paid ? (request.acknowledged ? "✅ Vous avez accepté ce compagnon" : "✅ Ce compagnon a accepté la mission") : isSos ? "✅ Mission verrouillée par un compagnon !" : "✅ Rendez-vous confirmé !"}
          </p>
          <div className="w-full bg-card rounded-3xl p-6 border-2 border-border shadow-sm">
            {request.student?.id === "me" ? (
              <div aria-label={request.student.firstName} className="h-40 w-40 rounded-full mx-auto grid place-items-center bg-accent text-primary text-5xl font-bold ring-4 ring-primary/30">
                {request.student.firstName.trim().charAt(0).toLocaleUpperCase("fr-FR")}
              </div>
            ) : (
              <img
                src={request.student?.photo}
                alt={request.student?.firstName}
                className="h-40 w-40 rounded-full mx-auto object-cover ring-4 ring-primary/30"
              />
            )}
            <p className="text-2xl font-bold mt-4">{request.student!.firstName}</p>
            <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
              <ExperienceBadgeChip missions={request.student!.missions} />
              <ThumbsCount thumbs={request.student!.thumbs} />
            </div>
            <p className="text-sm text-muted-foreground mt-2">
              {request.student!.missions} missions réalisées
              {isSos ? (request.arrivalAt != null ? ` · Arrivée prévue à ${formatArrivalTime(request.arrivalAt)}` : "") : paid ? " · Rendez-vous confirmé" : ""}
            </p>
            <p className="text-sm font-semibold mt-2">
              {request.student!.missedCount > 0
                ? `⚠️ ${request.student!.missedCount} rendez-vous non honoré${request.student!.missedCount > 1 ? "s" : ""}`
                : "✅ Aucun rendez-vous non honoré"}
            </p>
            <div className="mt-4 bg-warning/15 border-2 border-warning rounded-2xl p-3 text-left">
              <p className="text-sm font-bold">🔒 Vérifiez l'identité</p>
              <p className="text-sm text-muted-foreground mt-1">
                N'ouvrez la porte qu'à la personne montrée sur cette photo.
              </p>
            </div>
          </div>

          {!request.acknowledged && !paid && (
            <ReservationSummaryPanel request={request} serviceFee={SERVICE_FEE} hourlyRate={request.salaryNetHourly} />
          )}
          {paid && (
            <ReservationSummaryPanel
              request={request}
              serviceFee={SERVICE_FEE}
              hourlyRate={request.salaryNetHourly}
            />
          )}


          {showContractQ && contractFlow && request.student ? (
            <ContractFlow
              companionId={request.student.id}
              companionName={request.student.firstName}
              missionTs={request.scheduledAt ?? request.createdAt}
              durationHours={hours}
              mission={{ address: request.address, need: request.need, salaryNet: request.salaryNetHourly ?? minHourlyNetFor(request.need) }}
              missionId={request.id}
              onBack={() => setShowContractQ(false)}
              onSigned={(signed) => {
                store.updateRequest(request.id, { contractId: signed.contractId, contractAnswerDeadline: signed.deadline });
                setShowContractQ(false);
                setContractOk(true);
              }}
            />
          ) : complianceCheck ? (
            <>
              <CesuRecurrenceModal
                companionId={request.student!.id}
                companionName={request.student!.firstName}
                check={complianceCheck}
                dismissible
                onClose={() => { store.discardRequest(request.id); onEditRequest(request); }}
                onContinue={() => (contractFlow ? setShowContractQ(true) : setContractOk(true))}
                onSwitchCompanion={(companionId) => {
                  store.updateRequest(request.id, { preferredCompanionId: companionId });
                  store.refuseCompanion(request.id, "Le particulier a choisi un autre compagnon.");
                  setContractOk(false);
                }}
              />
              {responseLeftLabel && (
                <p className="w-full text-center text-sm font-bold text-destructive">
                  Merci de répondre dans les 5 min : il vous reste {responseLeftLabel}
                </p>
              )}
            </>
          ) : !request.acknowledged ? (
            <div className="w-full rounded-2xl border-2 border-primary bg-accent p-4 text-left">
              <p className="text-sm font-black">📩 Accusé de réception</p>
              <p className="text-xs text-muted-foreground mt-1">
                Confirmez que vous avez bien pris connaissance de l'intervention de {request.student!.firstName}.
              </p>
              <button
                onClick={() => store.acknowledgeRequest(request.id)}
                className="btn-huge bg-primary text-primary-foreground w-full mt-3"
              >
                👍 C'est noté !
              </button>
              {!request.demo && !request.scheduledAt && (
                <>
                  {!refusing ? (
                    <button
                      type="button"
                      onClick={() => setRefusing(true)}
                      className="py-4 rounded-2xl border-2 border-border bg-card font-bold text-sm w-full mt-2"
                    >
                      Refuser ce compagnon
                    </button>
                  ) : (
                    <div className="mt-3 rounded-2xl border-2 border-border bg-card p-3 text-left flex flex-col gap-2">
                      <p className="text-sm font-bold">Pourquoi refusez-vous ce compagnon ?</p>
                      <label className="flex items-center gap-2 text-sm font-semibold">
                        <input type="radio" name="refuse-reason" checked={refuseReason === "late"} onChange={() => setRefuseReason("late")} />
                        Heure d'arrivée trop tardive
                      </label>
                      <label className="flex items-center gap-2 text-sm font-semibold">
                        <input type="radio" name="refuse-reason" checked={refuseReason === "other"} onChange={() => setRefuseReason("other")} />
                        Autre raison
                      </label>
                      {refuseReason === "other" && (
                        <>
                          <p className="text-xs text-muted-foreground">
                            Ce texte sera visible par le compagnon, merci de rester factuel.
                          </p>
                          <textarea
                            value={refuseText}
                            onChange={(e) => setRefuseText(e.target.value.slice(0, 100))}
                            maxLength={100}
                            rows={2}
                            placeholder="Votre raison (100 caractères max)"
                            className="w-full rounded-xl border-2 border-border bg-background p-3 text-sm"
                          />
                        </>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => { setRefusing(false); setRefuseReason(""); setRefuseText(""); }}
                          className="py-3 rounded-2xl border-2 border-border bg-background font-bold text-sm"
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          disabled={!refuseReason || (refuseReason === "other" && !refuseText.trim())}
                          onClick={confirmRefuse}
                          className="py-3 rounded-2xl bg-destructive text-destructive-foreground font-bold text-sm disabled:opacity-50"
                        >
                          Confirmer le refus
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
              {responseLeftLabel && (
                <p className="text-sm font-bold text-destructive mt-3 text-center">
                  Merci de répondre dans les 5 min : il vous reste {responseLeftLabel}
                </p>
              )}
            </div>
          ) : !paid ? (
            <>
              <div className="w-full bg-success/10 border-2 border-success/40 rounded-2xl p-3 text-left">
                <p className="text-sm font-bold text-success">
                  💚 Frais de service Solélia : {formatPrice(SERVICE_FEE)} € — seul montant réglé sur la plateforme
                </p>
              </div>
              <button onClick={() => setShowPay(true)} className="btn-huge bg-primary text-primary-foreground w-full">
                {deferred ? "💳 Récapitulatif et enregistrer ma carte" : `💳 Finaliser — ${formatPrice(SERVICE_FEE)} €`}
              </button>
              <p className="text-xs text-muted-foreground">
                {deferred
                  ? `Aucun débit aujourd'hui : les ${formatPrice(SERVICE_FEE)} € seront prélevés 24 h avant la mission. Les coordonnées du compagnon seront révélées après confirmation.`
                  : "Les coordonnées du compagnon seront révélées après paiement."}
              </p>
            </>
          ) : (
            <>
              {request.deferredCharge ? (
                <DeferredPaymentStatus
                  missionId={request.id}
                  scheduledChargeAt={request.scheduledChargeAt ?? null}
                />
              ) : (
                <div className="w-full bg-success/10 border-2 border-success rounded-2xl p-4">
                  <p className="text-lg font-bold text-success">✅ Paiement confirmé</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Reçu envoyé par SMS · ajouté à votre compte
                  </p>
                </div>
              )}
              <CompanionContactButtons request={request} />
              <MissionClosureBlock request={request} role="family" />
            </>
          )}
          {!!request.scheduledAt && paid && <ScheduleManageBlock request={request} paid={paid} />}
          {!paid && !isMissionStarted(request) && (
            <button
              type="button"
              onClick={() => onEditRequest()}
              className="py-4 rounded-2xl border-2 border-primary text-primary font-bold text-sm w-full"
            >
              ← Modifier ma demande
            </button>
          )}
          <button onClick={onDone} className="text-base text-muted-foreground underline">Terminer</button>
        </>
      )}
    </div>

  );
}

function PaymentScreen({
  request,
  companion,
  hours,
  need,
  childAges,
  deferred = false,
  chargeAt = null,
  onDone,
  onBack,
}: {
  request: Request;
  companion: Companion;
  hours: number;
  need: NeedType;
  childAges?: string[];
  deferred?: boolean; // mission à plus de 24 h : enregistrement de carte, pas de débit
  chargeAt?: number | null; // date/heure prévue du débit (J-24 h)
  onDone: (salaireNetHoraire: number) => boolean;
  onBack: () => void;
}) {
  const [method, setMethod] = useState<"card" | "apple" | "paypal">("card");
  const [processing, setProcessing] = useState(false);
  const [salaryError, setSalaryError] = useState(false);
  const salaryErrorRef = useRef<HTMLParagraphElement>(null);
  const showSalaryError = () => {
    setSalaryError(true);
    setTimeout(() => salaryErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  };
  const [card, setCard] = useState("");
  const [exp, setExp] = useState("");
  const [cvc, setCvc] = useState("");
  // Tarif choisi dans le formulaire de réservation, connu dès la création de la demande.
  const salaireNum = request.salaryNetHourly ?? minHourlyNetFor(request.need);
  const costEstimate = estimateMissionCost(salaireNum, hours);

  const pay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidHourlyNet(salaireNum, request.need)) {
      showSalaryError();
      return;
    }
    setSalaryError(false);
    setProcessing(true);
    setTimeout(() => {
      if (!onDone(salaireNum)) {
        setProcessing(false);
        showSalaryError();
      }
    }, 1500);
  };

  return (
    <form onSubmit={pay} className="flex-1 flex flex-col px-5 py-6 gap-5">
      <button type="button" onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
      <div>
        <h2 className="text-2xl font-black">Récapitulatif</h2>
        <p className="text-base text-muted-foreground mt-1">Mission acceptée par {companion.firstName}</p>
      </div>

      <div className="bg-card rounded-2xl p-5 border-2 border-border">
        <p className="text-base font-bold">Salaire net horaire proposé</p>
        <p className="text-lg font-black mt-1">{formatPrice(salaireNum)} €/h</p>
        <p className="text-xs text-muted-foreground mt-1">
          Tarif choisi dans le formulaire de réservation. Durée prévue : {hours}h — salaire estimé{" "}
          {formatPrice(salaireNum * hours)} €
        </p>
        <div className="h-px bg-border my-3" />
        <p className="text-sm font-semibold">
          <span className="text-2xl font-black text-foreground">+ </span>
          Frais de service Solélia Accompagnement : {formatPrice(SERVICE_FEE)} €
        </p>
        {sapDeclarationActive && (
          <p className="text-xs text-muted-foreground mt-2">
            Également éligible au crédit d'impôt de 50 %, versé l'année suivante.
          </p>
        )}
        <div className="mt-3 space-y-1">
          <p className="text-base font-semibold">
            Coût total avant crédit d'impôt (salaire + cotisations URSSAF + frais de service) : {formatPrice(costEstimate.avant)} €
          </p>
          <p className="text-lg font-black text-success">
            {sapDeclarationActive
              ? "Coût total après crédit d'impôt (-50 %)"
              : "Coût total après crédit d'impôt (-50 % sur le salaire et les cotisations)"} : {formatPrice(costEstimate.apres)} €
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Estimation indicative : le montant définitif du salaire et des cotisations est calculé par l'URSSAF.
          </p>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          ⚖️ En tant que particulier employeur, vous ne pouvez pas rémunérer en dessous du SMIC horaire net (congés
          payés inclus).{" "}
          <a
            href="https://www.urssaf.fr/accueil/outils-documentation/taux-baremes/montant-smic.html"
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-semibold text-primary"
          >
            Consultez le taux en vigueur sur le site de l'URSSAF
          </a>
          .
        </p>
        <div className="h-px bg-border my-4" />
        <div className="flex justify-between text-xl font-black">
          <span>{deferred ? "Débité 24 h avant la mission" : "À régler aujourd'hui"}</span>
          <span>{formatPrice(SERVICE_FEE)} €</span>
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">
          Seuls ces frais de service sont réglés par carte sur Solélia ; le salaire et les cotisations sont réglés séparément.
        </p>
      </div>

      <ReservationSummaryPanel request={request} serviceFee={SERVICE_FEE} hourlyRate={salaireNum || null} />

      {deferred && (
        <div className="bg-accent border-2 border-primary rounded-2xl p-4 text-left">
          <p className="text-sm font-black">🗓️ Aucun débit aujourd'hui</p>
          <p className="text-xs text-muted-foreground mt-2">
            Votre carte est simplement enregistrée pour confirmer la réservation. Les {formatPrice(SERVICE_FEE)} € de
            frais de service seront prélevés 24 h avant la mission
            {chargeAt ? `, soit le ${formatSchedule(chargeAt)}` : ""}.
          </p>
        </div>
      )}

      {companion.cesuActive ? (
        <div className="bg-success/10 border-2 border-success/40 rounded-2xl p-4 text-left">
          <p className="text-sm font-black text-success">
            ✅ Votre compagnon est agréé CESU+ Avance Immédiate !
          </p>
          <p className="text-xs text-muted-foreground mt-2">
            {deferred
              ? `Vos ${SERVICE_FEE} € de frais de service seront prélevés 24 h avant la mission.`
              : `Vous réglez aujourd'hui ${SERVICE_FEE} € de frais de service.`}{" "}
            Grâce à l'Avance Immédiate de l'URSSAF, vous bénéficiez automatiquement de vos 50 % de crédit d'impôt sur le salaire et les cotisations URSSAF.{" "}
            {sapDeclarationActive && <>Le crédit d'impôt sur les frais de service vous sera versé l'année suivante.{" "}</>}
            L'URSSAF prélèvera directement sur
            votre compte, sous 48 à 72h après la mission, le reste à charge estimé de la prestation (montant calculé
            lors du prélèvement URSSAF), et versera la rémunération à votre compagnon. Vous n'avez aucun salaire à lui
            verser la main à la main.
          </p>
        </div>
      ) : (
        <div className="bg-accent border-2 border-primary rounded-2xl p-4 text-left">
          <p className="text-sm font-black">⏳ Votre compagnon est en cours d'activation CESU+</p>
          <p className="text-xs text-muted-foreground mt-2">
            {deferred
              ? `Vos ${SERVICE_FEE} € de frais de service seront prélevés 24 h avant la mission.`
              : `Vous réglez aujourd'hui ${SERVICE_FEE} € de frais de service.`}{" "}
            Ce compagnon finalise son compte
            CESU+ : pour cette mission, vous réglerez directement son salaire de{" "}
            <b className="text-foreground">{formatPrice(salaireNum * hours)} €</b> sur place le jour de l'intervention
            (espèces, chèque ou virement immédiat). Solélia transmet la déclaration à l'URSSAF ; vous bénéficierez de
            votre crédit d'impôt de 50 % sur le salaire et les cotisations lors de votre déclaration d'impôts annuelle.
            {sapDeclarationActive && <> Le crédit d'impôt sur les frais de service vous sera également versé l'année suivante.</>}
          </p>
        </div>
      )}


      <div className="grid grid-cols-3 gap-2">
        {([
          { v: "card" as const, label: "💳 Carte" },
          { v: "apple" as const, label: " Pay" },
          { v: "paypal" as const, label: "PayPal" },
        ]).map((m) => (
          <button
            key={m.v}
            type="button"
            onClick={() => setMethod(m.v)}
            className={`py-3 rounded-2xl border-2 text-sm font-semibold ${
              method === m.v ? "border-primary bg-accent" : "border-border bg-card"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {method === "card" ? (
        <div className="flex flex-col gap-3">
          <input
            value={card}
            onChange={(e) =>
              setCard(
                e.target.value
                  .replace(/\D/g, "")
                  .slice(0, 16)
                  .replace(/(\d{4})(?=\d)/g, "$1 "),
              )
            }
            placeholder="XXXX XXXX XXXX XXXX"
            inputMode="numeric"
            autoComplete="cc-number"
            maxLength={19}
            required
            className="w-full px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none"
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              value={exp}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                // Suppression : ne pas réinsérer le « / » quand l'utilisateur efface.
                const deleting = e.target.value.length < exp.length;
                setExp(
                  digits.length > 2 || (digits.length === 2 && !deleting)
                    ? `${digits.slice(0, 2)}/${digits.slice(2)}`
                    : digits,
                );
              }}
              placeholder="MM/AA"
              inputMode="numeric"
              autoComplete="cc-exp"
              maxLength={5}
              required
              className="px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none"
            />
            <input value={cvc} onChange={(e) => setCvc(e.target.value)} placeholder="CVC" required className="px-5 py-4 rounded-2xl border-2 border-border bg-card text-lg focus:border-primary outline-none" />
          </div>
        </div>
      ) : (
        <div className="bg-accent rounded-2xl p-4 text-sm text-center">
          Vous serez redirigé vers {method === "apple" ? "Apple Pay" : "PayPal"} pour valider.
        </div>
      )}

      <div className="flex-1" />
      {salaryError && (
        <p ref={salaryErrorRef} role="alert" className="my-2 scroll-mt-24 text-sm font-semibold text-destructive text-center">
          {hourlyNetError(salaireNum, request.need)}
        </p>
      )}
      <button type="submit" disabled={processing} className="btn-huge bg-success text-success-foreground disabled:opacity-60">
        {processing
          ? "Traitement…"
          : deferred
            ? "Enregistrer ma carte et confirmer la réservation"
            : `Payer ${formatPrice(SERVICE_FEE)} € et confirmer la mission`}
      </button>
      <p className="text-xs text-muted-foreground text-center">🔒 Paiement sécurisé — démo</p>
    </form>
  );
}

/* ---------------- STUDENT ---------------- */

type EnrollStatus = "none" | "pending" | "approved" | "rejected" | "changes_requested";

const WELCOME_KEY = "solelia-companion-welcome-dismissed";

function CompanionWelcomeBanner({ firstName }: { firstName: string }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    setHidden(window.localStorage?.getItem(WELCOME_KEY) === "1");
  }, []);
  if (hidden) return null;
  return (
    <div className="rounded-2xl border-2 border-success/50 bg-success/10 p-4">
      <p className="text-base font-bold">
        🎉 Félicitations {firstName} ! Votre dossier est validé, bienvenue parmi les Compagnons Solélia. Vous pouvez
        désormais consulter les offres et démarrer vos missions.
      </p>
      <button
        onClick={() => {
          window.localStorage?.setItem(WELCOME_KEY, "1");
          setHidden(true);
        }}
        className="mt-2 text-sm font-bold underline"
      >
        Fermer
      </button>
    </div>
  );
}
type CompanionApplicationRow = Database["public"]["Tables"]["companion_applications"]["Row"];

const DEMO_KEY = "solelia-companion-demo";

function useMyApplication(userId: string | undefined) {
  return useQuery({
    queryKey: ["my-application", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companion_applications")
        .select("*")
        .eq("user_id", userId!)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    enabled: !!userId,
  });
}

function StudentFlow() {
  const restrictions = useCompanionRestrictions();
  const { session, loading: sessionLoading } = useSession();
  const qc = useQueryClient();
  const myApp = useMyApplication(session?.user.id);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    setDemo(window.localStorage?.getItem(DEMO_KEY) === "1");
  }, []);
  const saveDemo = (v: boolean) => {
    setDemo(v);
    if (v) window.localStorage?.setItem(DEMO_KEY, "1");
    else window.localStorage?.removeItem(DEMO_KEY);
  };
  // Mode test local (missions DÉMO stockées seulement dans ce navigateur)
  const [testOn, setTestOn] = useState(false);
  useEffect(() => {
    setTestOn(window.localStorage?.getItem("solelia-companion-test") === "1");
  }, []);
  const saveTestOn = (v: boolean) => {
    setTestOn(v);
    if (v) window.localStorage?.setItem("solelia-companion-test", "1");
    else window.localStorage?.removeItem("solelia-companion-test");
  };
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<"home" | "missions" | "accepted">("home");
  const [missionsTab, setMissionsTab] = useState<"today" | "rdv">("today");
  const allSearching = useStore((s) => s.requests.filter((r) => r.status === "searching"));
  const mine = useStore((s) =>
    s.requests.filter((r) => r.student?.id === "me" && (r.status === "accepted" || r.status === "cancelled")),
  );
  const active = useStore((s) => (openId ? s.requests.find((r) => r.id === openId) : undefined));
  const settings = useCompanionSettings();
  const myFirstName = myApp.data?.first_name?.trim() || "Vous";
  // Compagnon connecté (démo : profil fictif portant le prénom de sa candidature)
  const me: Companion = { ...COMPANIONS[0], id: "me", firstName: myFirstName, photo: "" };
  // Une mission acceptée non confirmée par le particulier bloque toute autre acceptation.
  const pendingConfirmation = mine.some(
    (r) => !r.demo && !r.scheduledAt && r.status === "accepted" && !r.acknowledged,
  );
  // Contrats adressés au compagnon connecté : une mission sous contrat n'est visible que de lui.
  const contractLinks = useMyContractLinks(session?.user.id).data ?? [];
  const [contractViewId, setContractViewId] = useState<string | null>(null);

  const available = allSearching.filter((r) => {
    if (r.contractId) {
      const link = contractLinks.find((l) => l.id === r.contractId);
      if (!link || !["awaiting_companion", "in_force"].includes(link.status)) return false;
    }
    if (r.demo && !demo && !testOn) return false;
    if (r.declinedBy?.includes(me.id)) return false;
    if (session?.user.id && r.declinedBy?.includes(session.user.id)) return false;
    if (companionDistance(r) > settings.radiusKm) return false;
    if ((r.durationHours ?? 1) < settings.minDurationH) return false;
    const needOk =
      settings.tasks.includes(r.need) ||
      (!ALL_COMPANION_NEEDS.includes(r.need) && settings.tasks.includes("Présence et Compagnie"));
    if (!needOk) return false;
    if (!settings.acceptPets && r.need === "Sortir ou nourrir animal de compagnie") return false;
    return true;
  });

  // Une candidature incomplète est toujours affichée « Dossier à compléter »
  const missing = myApp.data ? missingCompanionItems(myApp.data) : [];
  const effectiveApp =
    myApp.data && missing.length > 0
      ? {
          ...myApp.data,
          status: "changes_requested" as const,
          reject_reason: myApp.data.reject_reason || `Éléments manquants : ${missing.join(", ")}.`,
        }
      : (myApp.data ?? null);
  const status: EnrollStatus = demo ? "approved" : (effectiveApp?.status ?? "none");
  // Contrôle serveur des signatures (comptes existants et futures versions compris).
  const companionSignatures = useSignatureStatus(session?.user.id, "companion", !demo && status === "approved");

  if (session && restrictions[session.user.id] && restrictions[session.user.id].status !== "active") {
    return <div className="flex flex-col gap-4"><CompanionRestrictionNotice userId={session.user.id} /><AccountMenu /></div>;
  }

  if (status !== "approved") {
    return (
      <StudentEnroll
        session={session}
        app={effectiveApp}
        loading={sessionLoading || (!!session && myApp.isLoading)}
        onDemo={() => saveDemo(true)}
        onSubmitted={() => qc.invalidateQueries({ queryKey: ["my-application"] })}
      />
    );
  }


  if (!demo && session && companionSignatures.data && companionSignatures.data.missing.length > 0) {
    return (
      <div className="flex flex-col gap-4">
        <div className="text-center">
          <h2 className="text-2xl font-black">Signature des documents</h2>
          <p className="text-sm text-muted-foreground mt-1">Signez la version en vigueur de vos documents pour accepter des missions.</p>
        </div>
        <SignDocumentsForm role="companion" userId={session.user.id} />
        <AccountMenu />
      </div>
    );
  }

  if (contractViewId && session) {
    const contractReq = allRequestsForContract(store.getState().requests, contractViewId);
    return (
      <ContractCompanionView
        contractId={contractViewId}
        userId={session.user.id}
        onBack={() => setContractViewId(null)}
        onOpenAccount={() => { setContractViewId(null); setView("home"); }}
        onSigned={() => {
          // La mission est acceptée pour ce compagnon (toujours sur rendez-vous : pas d'heure d'arrivée).
          if (contractReq) store.acceptRequest(contractReq.id, 0, me);
          setContractViewId(null);
          if (contractReq) setOpenId(contractReq.id);
        }}
        onRefused={() => {
          if (contractReq) store.releaseContractRequest(contractReq.id, session.user.id, "refused");
          setContractViewId(null);
        }}
      />
    );
  }

  if (active) return <StudentDetail request={active} onBack={() => setOpenId(null)} blocked={pendingConfirmation} onOpenContract={active.contractId ? () => setContractViewId(active.contractId!) : undefined} />;

  const acceptedList = mine.filter((r) => !r.demo || demo || testOn);
  const upcomingCount = splitAccepted(acceptedList).upcoming.length;
  const menu = (
    <AccountMenu
      missions={{ count: available.length, onOpen: () => setView("missions") }}
      accepted={{ count: upcomingCount, onOpen: () => setView("accepted") }}
    />
  );

  if (view === "accepted")
    return (
      <CompanionAcceptedMissions
        accepted={acceptedList}
        onOpen={(id) => setOpenId(id)}
        onBack={() => setView("home")}
        menu={menu}
      />
    );

  if (view === "missions")
    return (
      <CompanionMissions
        missions={available}
        menu={menu}
        me={me}
        testMode
        onTestToggle={saveTestOn}
        tab={missionsTab}
        setTab={setMissionsTab}
        onBack={() => setView("home")}
        onAccepted={(id) => setOpenId(id)}
        onOpenContract={(cid) => setContractViewId(cid)}
        blocked={pendingConfirmation}
      />
    );

  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-5">
      <div className="w-full flex items-center justify-between">
        {menu}
      </div>
      <RefusedNotices meId={me.id} />
      <AccountStatusBanner />
      {demo && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-primary/40 bg-accent p-3">
          <p className="text-sm font-bold">👁️ Mode démo — espace Compagnon validé</p>
          <button
            onClick={() => saveDemo(false)}
            className="text-sm font-bold text-primary underline shrink-0"
          >
            Quitter
          </button>
        </div>
      )}
      {!demo && myApp.data?.status === "approved" && (
        <CompanionWelcomeBanner firstName={myApp.data.first_name} />
      )}
      <button
        onClick={() => setView("missions")}
        className="btn-huge relative border-[3px] border-mission-violet bg-mission-coral text-mission-coral-foreground"
      >
        <span className="flex items-center justify-center gap-3">
          Missions proposées
          <span className="min-w-10 rounded-full bg-mission-violet px-3 py-1 text-xl font-black text-background">
            {available.length}
          </span>
        </span>
      </button>
      <button
        onClick={() => setView("accepted")}
        className="btn-huge relative border-[3px] border-mission-orange bg-mission-green text-mission-green-foreground"
      >
        <span className="flex items-center justify-center gap-3">
          Missions acceptées
          <span className="min-w-10 rounded-full bg-background px-3 py-1 text-xl font-black text-mission-green">
            {upcomingCount}
          </span>
        </span>
      </button>

      <CompanionProfilePanel />

      <AccountInfoPanel />

      <CompanionAvailabilityPanel companionId={COMPANIONS[0].id} />

      <CguPanel />
    </div>
  );
}

const ALL_COMPANION_NEEDS: NeedType[] = ALL_NEEDS;

// Mission liée à un contrat (first_mission_id côté base, contractId côté store).
function allRequestsForContract(requests: Request[], contractId: string) {
  return requests.find((r) => r.contractId === contractId);
}

// Distance simulée stable par demande (démo) ; les missions de test portent leur distance réelle.
function companionDistance(r: Request) {
  if (r.distanceKm != null) return r.distanceKm;
  return Math.round((([...r.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 90) / 10 + 0.5) * 10) / 10;
}

function missionLabel(n: NeedType) {
  if (n === "Courses urgentes") return "Courses";
  return n.includes("/") ? n.replace("/", " / ") : n;
}

function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayHeading(ts: number) {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  if (dayKey(ts) === dayKey(Date.now())) return "Aujourd'hui";
  if (dayKey(ts) === dayKey(tomorrow)) return "Demain";
  const s = new Date(ts).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildDemoMissions(): Request[] {
  const now = Date.now();
  const at = (days: number, h: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(h, 0, 0, 0);
    return d.getTime();
  };
  const base = { phone: "06 00 00 00 00", seniorName: "Particulier (démo)", status: "searching" as const, demo: true };
  return [
    { ...base, id: "demo-a", flow: "sos", need: "Présence et Compagnie", address: "3 rue Sérurier, 02000 Laon", city: "Laon", createdAt: now - 5 * 60_000, scheduledAt: null, durationHours: 2, salaryNetHourly: 12, distanceKm: 1.2, missionInfo: "Discussion et jeux de société avec ma mère." },
    { ...base, id: "demo-b", flow: "sos", need: "Courses urgentes", address: "12 rue Châtelaine, 02000 Laon", city: "Laon", createdAt: now - 20 * 60_000, scheduledAt: null, durationHours: 1, distanceKm: 2.1, missionInfo: "Quelques courses à la supérette du quartier." },
    { ...base, id: "demo-c", flow: "scheduled", need: "Courses urgentes", address: "20 avenue Carnot, 02000 Laon", city: "Laon", createdAt: now, scheduledAt: at(2, 14), durationHours: 1, distanceKm: 0.8, missionInfo: "Aide aux courses au supermarché." },
    { ...base, id: "demo-d", flow: "scheduled", need: "Garde d'enfants", address: "5 place du Général Leclerc, 02000 Laon", city: "Laon", createdAt: now, scheduledAt: at(3, 9), durationHours: 3, childAge: "6", salaryNetHourly: 12.5, distanceKm: 2.6 },
    { ...base, id: "demo-e", flow: "scheduled", need: "Présence et Compagnie", address: "8 rue du Bourg, 02000 Laon", city: "Laon", createdAt: now, scheduledAt: at(5, 10), durationHours: 2, distanceKm: 1.9, missionInfo: "Accompagnement pour une promenade." },
    { ...base, id: "demo-f", flow: "scheduled", need: "Présence et Compagnie", address: "2 place de l'Hôtel de Ville, 02500 Hirson", city: "Hirson", createdAt: now, scheduledAt: at(4, 15), durationHours: 2, distanceKm: 40, missionInfo: "Mission éloignée (test du filtre de rayon)." },
  ];
}

function buildDemoAccepted(me: Companion): Request[] {
  const now = Date.now();
  const at = (days: number, h: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(h, 0, 0, 0);
    return d.getTime();
  };
  const base = { demo: true, student: me, salaryNetHourly: 12, createdAt: now };
  const arrival = simulatedArrival(me.distanceKm, 2, now);
  return [
    ...(arrival ? [{ ...base, ...arrival, id: "demo-acc-a", flow: "sos", need: "Présence et Compagnie", status: "accepted", acceptedAt: now, scheduledAt: null, durationHours: 2, seniorName: "Mme Lefèvre", phone: "06 00 00 00 01", address: "14 rue Saint-Martin, 02000 Laon", city: "Laon" }] : []),
    { ...base, id: "demo-acc-b", flow: "scheduled", need: "Courses urgentes", status: "accepted", acceptedAt: now, scheduledAt: at(2, 14), durationHours: 1, seniorName: "M. Bernard", phone: "06 00 00 00 02", address: "7 rue d'Isle, 02100 Saint-Quentin", city: "Saint-Quentin", missionInfo: "Aide aux courses." },
    { ...base, id: "demo-acc-c", flow: "scheduled", need: "Présence et Compagnie", status: "accepted", acceptedAt: at(-3, 12), scheduledAt: at(-1, 10), durationHours: 2, completion: "validated", familyValidatedAt: at(-1, 12), companionValidatedAt: at(-1, 12), hoursToDeclare: 2, seniorName: "Mme Garnier", phone: "06 00 00 00 03", address: "22 rue du Château, 02200 Soissons", city: "Soissons", missionInfo: "Accompagnement promenade." },
    { ...base, id: "demo-acc-d", flow: "scheduled", need: "Garde d'enfants", status: "cancelled", cancelledBy: "family", acceptedAt: now, scheduledAt: at(4, 9), durationHours: 3, seniorName: "Particulier démo", phone: "06 00 00 00 04", address: "3 rue de la République, 02400 Château-Thierry", city: "Château-Thierry" },
  ] as Request[];
}

function AcceptedCard({ r, onOpen }: { r: Request; onOpen: () => void }) {
  const hours = r.durationHours ?? 1;
  const rate = r.salaryNetHourly ?? minHourlyNetFor(r.need);
  const cancelled = r.status === "cancelled";
  const btn = "flex min-h-14 items-center justify-center rounded-2xl border-2 px-2 text-center text-base font-bold";
  return (
    <div className="flex flex-col gap-2 rounded-2xl border-2 border-border bg-card p-4 text-base">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-lg font-black">{missionLabel(r.need)}</p>
        {r.demo && <span className="rounded-full bg-mission-violet px-2 py-0.5 text-sm font-black text-background">DÉMO</span>}
      </div>
      {cancelled && (
        <p className="rounded-xl bg-destructive/10 p-2 font-bold text-destructive">Annulée par la famille — ne vous déplacez pas</p>
      )}
      <p>📅 {formatMissionRange(r)}</p>
      <p>📍 {r.address}</p>
      <p>👤 {r.seniorName === "Vous" ? "Famille" : r.seniorName}</p>
      <p>📞 {r.phone}</p>
      <p>⏱️ {hours} h · Total net : <b>{formatPrice(rate * hours)} €</b></p>
      {!cancelled && (
        <div className="grid grid-cols-3 gap-2 pt-1">
          <a href={`tel:${r.phone.replace(/\s/g, "")}`} className={`${btn} border-success bg-success text-background`}>📞 Appeler</a>
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.address)}`} target="_blank" rel="noreferrer" className={`${btn} border-border bg-background`}>🗺️ Itinéraire</a>
          <button onClick={onOpen} className={`${btn} border-mission-violet bg-background`}>Voir le détail</button>
        </div>
      )}
    </div>
  );
}

const TAKEN_MSG = "Cette mission vient d'être acceptée par un autre compagnon.";
const TEST_MSG = "Mode test : aucune donnée réelle n'a été envoyée.";

function splitAccepted(accepted: Request[]) {
  const done = (r: Request) => r.completion === "validated" || r.completion === "auto_validated";
  return {
    cancelled: accepted.filter((r) => r.status === "cancelled"),
    done: accepted.filter((r) => r.status === "accepted" && done(r)),
    upcoming: accepted
      .filter((r) => r.status === "accepted" && !done(r))
      .sort((a, b) => (getMissionStart(a) ?? 0) - (getMissionStart(b) ?? 0)),
  };
}

function CompanionAcceptedMissions({
  accepted,
  onOpen,
  onBack,
  menu,
}: {
  accepted: Request[];
  onOpen: (id: string) => void;
  onBack: () => void;
  menu: React.ReactNode;
}) {
  const { upcoming, done, cancelled } = splitAccepted(accepted);
  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-4 text-base">
      <div className="w-full flex items-center justify-between gap-3">
        {menu}
        <button onClick={onBack} className="rounded-xl border-2 border-border bg-card px-4 py-2 font-bold">
          ← Retour
        </button>
      </div>
      <h2 className="text-2xl font-black">Missions acceptées</h2>
      {accepted.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">Aucune mission acceptée pour le moment.</p>
      ) : (
        ([["À venir", upcoming], ["Terminées", done], ["Annulées par la famille", cancelled]] as const).map(([title, items]) =>
          items.length > 0 && (
            <div key={title} className="flex flex-col gap-2">
              <h3 className="mt-2 text-lg font-black">{title}</h3>
              {items.map((r) => <AcceptedCard key={r.id} r={r} onOpen={() => onOpen(r.id)} />)}
            </div>
          ),
        )
      )}
    </div>
  );
}

// Message affiché une seule fois au compagnon refusé par un particulier.
function RefusedNotices({ meId }: { meId: string }) {
  const requests = useStore((s) => s.requests);
  const notices = requests.flatMap((r) =>
    (r.refusedNotices ?? [])
      .filter((n) => n.companionId === meId && !n.seen)
      .map((n) => ({ requestId: r.id, need: r.need, notice: n })),
  );
  if (notices.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {notices.map(({ requestId, need, notice }) => (
        <div key={`${requestId}-${notice.createdAt}`} className="rounded-2xl border-2 border-warning bg-warning/10 p-4 text-left">
          <p className="text-sm font-semibold">
            Le particulier n'a pas retenu votre proposition pour la mission « {missionLabel(need)} » : {notice.reason}.
          </p>
          <button
            type="button"
            onClick={() => store.markRefusedNoticeSeen(requestId, meId)}
            className="mt-2 py-2 px-6 rounded-xl border-2 border-border bg-card font-bold text-sm"
          >
            OK
          </button>
        </div>
      ))}
    </div>
  );
}

function CompanionMissions({
  missions,
  me,
  testMode,
  blocked,
  tab,
  setTab,
  onBack,
  onAccepted,
  onOpenContract,
  onTestToggle,
  menu,
}: {
  onTestToggle?: (v: boolean) => void;
  menu: React.ReactNode;
  missions: Request[];
  me: Companion;
  testMode: boolean;
  tab: "today" | "rdv";
  setTab: (tab: "today" | "rdv") => void;
  onBack: () => void;
  onAccepted: (id: string) => void;
  onOpenContract: (contractId: string) => void;
  blocked?: boolean;
}) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Missions déjà prises par un autre compagnon mais encore affichées (test du premier qui répond)
  const [ghosts, setGhosts] = useState<Request[]>([]);

  const all = [...ghosts.filter((g) => !missions.some((m) => m.id === g.id)), ...missions];
  const today = all.filter((r) => r.flow !== "scheduled" && !r.scheduledAt).sort((a, b) => b.createdAt - a.createdAt);
  const rdv = all.filter((r) => r.flow === "scheduled" || !!r.scheduledAt).sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0));

  const accept = (r: Request, arrival?: Arrival) => {
    if (blocked) return setNotice("Vous avez une mission en attente de confirmation du particulier.");
    if (!r.scheduledAt && (!arrival || !checkArrival({ ...arrival, durationHours: r.durationHours ?? 1, now: Date.now() }).ok)) return;
    const ok = store.acceptRequest(r.id, 0, me, arrival);
    setGhosts((g) => g.filter((x) => x.id !== r.id));
    setDetailId(null);
    if (!ok) return setNotice(TAKEN_MSG);
    if (r.demo) setNotice(TEST_MSG);
    onAccepted(r.id);
  };
  const decline = (r: Request) => {
    store.declineRequest(r.id, me.id);
    setGhosts((g) => g.filter((x) => x.id !== r.id));
    setDetailId(null);
    setNotice(r.demo ? `Mission refusée. ${TEST_MSG}` : "Mission refusée. Elle n'apparaîtra plus dans votre liste.");
  };
  const simulateTaken = () => {
    const target = all.find((r) => r.demo && !ghosts.some((g) => g.id === r.id));
    if (!target) return setNotice("Générez d'abord des missions de test.");
    const arrival = target.scheduledAt ? undefined : simulatedArrival(COMPANIONS[1].distanceKm, target.durationHours ?? 1);
    if ((!target.scheduledAt && !arrival) || !store.acceptRequest(target.id, 1, undefined, arrival)) return setNotice("Aucun compagnon de test disponible pour ces horaires.");
    setGhosts((g) => [...g, target]);
    setNotice(`Mission « ${missionLabel(target.need)} » prise par un autre compagnon : cliquez sur Accepter pour voir le message.`);
  };

  const detail = detailId ? all.find((r) => r.id === detailId) : undefined;
  if (detail)
    return (
      <div className="flex-1 flex flex-col px-5 py-6 gap-5 text-base">
        <button onClick={() => setDetailId(null)} className="self-start rounded-xl border-2 border-border bg-card px-4 py-2 font-bold">
          ← Retour
        </button>
        <MissionInfo r={detail} full />
        <MissionActions key={detail.id} request={detail} blocked={blocked} onAccept={(arrival) => accept(detail, arrival)} onDecline={() => decline(detail)} onOpenContract={detail.contractId ? () => onOpenContract(detail.contractId!) : undefined} />
      </div>
    );

  const list = tab === "today" ? today : rdv;
  const tabCls = (on: boolean) =>
    `rounded-2xl border-2 px-1 py-3 text-base leading-tight font-bold transition-colors ${on ? "border-mission-violet bg-mission-violet text-background" : "border-border bg-card text-foreground"}`;

  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-4 text-base">
      <div className="w-full flex items-center justify-between gap-3">
        {menu}
        <button onClick={onBack} className="rounded-xl border-2 border-border bg-card px-4 py-2 font-bold">
          ← Retour
        </button>
      </div>
      <h2 className="text-2xl font-black">Missions proposées</h2>
      <RefusedNotices meId={me.id} />
      <div className="grid grid-cols-2 gap-2">
        <button className={tabCls(tab === "today")} onClick={() => setTab("today")}>Aujourd'hui ({today.length})</button>
        <button className={tabCls(tab === "rdv")} onClick={() => setTab("rdv")}>Sur rendez-vous ({rdv.length})</button>
      </div>
      {notice && (
        <div className="rounded-2xl border-2 border-mission-violet/40 bg-accent p-4 font-semibold flex justify-between gap-3">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Fermer" className="shrink-0 font-black">✕</button>
        </div>
      )}
      {list.length === 0 && <p className="py-10 text-center text-muted-foreground">Aucune mission pour le moment.</p>}
      {tab === "today"
        ? list.map((r) => (
            <MissionCard key={r.id} r={r} blocked={blocked} onOpen={() => setDetailId(r.id)} onAccept={(arrival) => accept(r, arrival)} onDecline={() => decline(r)} onOpenContract={r.contractId ? () => onOpenContract(r.contractId!) : undefined} />
          ))
        : list.map((r, i) => {
            const showHead = i === 0 || dayKey(list[i - 1].scheduledAt ?? 0) !== dayKey(r.scheduledAt ?? 0);
            return (
              <div key={r.id} className="flex flex-col gap-2">
                {showHead && <h3 className="mt-2 text-lg font-black">{dayHeading(r.scheduledAt ?? Date.now())}</h3>}
                <MissionCard r={r} blocked={blocked} onOpen={() => setDetailId(r.id)} onAccept={(arrival) => accept(r, arrival)} onDecline={() => decline(r)} onOpenContract={r.contractId ? () => onOpenContract(r.contractId!) : undefined} />
              </div>
            );
          })}

      {testMode && (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border-2 border-dashed border-border bg-card p-4">
          <p className="text-lg font-bold">🧪 Mode test</p>
          <p className="text-muted-foreground">Missions fictives, visibles uniquement sur cet appareil. Domicile simulé : Laon.</p>
          <button onClick={() => { store.addDemoRequests([...buildDemoMissions(), ...buildDemoAccepted(me)]); onTestToggle?.(true); setGhosts([]); setNotice("10 missions de test générées : 6 à accepter, 4 déjà acceptées (voir l'onglet Acceptées)."); }} className="rounded-2xl border-2 border-foreground bg-background py-4 font-bold">
            Générer des missions de test
          </button>
          <button onClick={() => { store.removeDemoRequests(); onTestToggle?.(false); setGhosts([]); setNotice("Missions de test supprimées."); }} className="rounded-2xl border-2 border-foreground bg-background py-4 font-bold">
            Supprimer les missions de test
          </button>
          <button onClick={simulateTaken} className="rounded-2xl border-2 border-foreground bg-background py-4 font-bold">
            Simuler une mission prise par un autre compagnon
          </button>
        </div>
      )}
    </div>
  );
}

function MissionInfo({ r, full }: { r: Request; full?: boolean }) {
  const hours = r.durationHours ?? 1;
  const rate = r.salaryNetHourly ?? minHourlyNetFor(r.need);
  return (
    <div className="flex flex-col gap-1 text-base">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xl font-black">{missionLabel(r.need)}</p>
        {r.demo && <span className="shrink-0 rounded-full bg-mission-violet px-2 py-0.5 text-sm font-black text-background">DÉMO</span>}
      </div>
      <p className="font-semibold">🗓️ {r.scheduledAt ? formatSchedule(r.scheduledAt) : "Aujourd'hui, dès que possible"}</p>
      <p>📍 {r.address}</p>
      <p className="text-muted-foreground">🧭 {companionDistance(r)} km de chez vous</p>
      <p>⏱️ {hours} h</p>
      <p><span className="text-lg font-black">💶 Total net : {formatPrice(rate * hours)} €</span><span className="text-base font-normal">, soit {formatPrice(rate)} € net/h</span></p>
      {r.contractId && (
        <p className="rounded-xl bg-mission-violet/10 text-mission-violet text-sm font-bold px-3 py-2 mt-1">
          📄 Mission avec contrat de travail (CDI ou CDD)
          {r.contractAnswerDeadline != null && (
            <span className="block mt-1">Répondez avant le {format(new Date(r.contractAnswerDeadline), "EEEE d MMMM 'à' HH:mm", { locale: fr })}.</span>
          )}
        </p>
      )}
      {full && (
        <div className="mt-2 flex flex-col gap-1">
          {r.childAge && <p>🎂 Enfant : {r.childAge} ans</p>}
          {r.childAges && r.childAges.length > 0 && <p>🎂 Enfants : {r.childAges.join(", ")} ans</p>}
          {r.childrenCount && <p>🧸 {r.childrenCount}</p>}
          {r.childLevel && <p>🎒 Niveau : {r.childLevel}{r.childClass ? ` — ${r.childClass}` : ""}</p>}
          {r.escortDestination && <p>🚸 {r.escortDestination}{r.escortDetail ? ` — ${r.escortDetail}` : ""}</p>}
          {r.need === "Retrait ou dépôt d'un colis" && <p>📦 {r.parcelWeight} · {r.parcelSize}</p>}
          {r.missionInfo && <p className="rounded-xl bg-accent p-3">🗒️ {r.missionInfo}</p>}
          {r.extraInfo && <p className="rounded-xl bg-accent p-3">📝 {r.extraInfo}</p>}
          {r.otherDetail && <p>✏️ {r.otherDetail}</p>}
        </div>
      )}
    </div>
  );
}

function MissionActions({ request, onAccept, onDecline, onOpenContract, blocked }: { request: Request; onAccept: (arrival?: Arrival) => void; onDecline: () => void; onOpenContract?: () => void; blocked?: boolean }) {
  const [confirm, setConfirm] = useState<"accept" | "decline" | null>(null);
  const input = useArrivalInput(request.durationHours ?? 1);
  const rapid = !request.scheduledAt;
  // Mission sous contrat : aucune acceptation rapide, la lecture du contrat est obligatoire.
  if (request.contractId && request.contractAnswerDeadline && request.status === "searching")
    return (
      <Button onClick={onOpenContract} className="min-h-14 rounded-2xl bg-mission-violet text-lg font-bold text-background">
        📄 Lire le contrat
      </Button>
    );
  if (blocked)
    return (
      <div className="flex flex-col gap-2">
        <Button disabled className="min-h-14 rounded-2xl bg-success text-lg font-bold text-success-foreground">✅ Accepter</Button>
        <p className="text-center text-sm font-semibold text-muted-foreground">
          Vous avez une mission en attente de confirmation du particulier.
        </p>
      </div>
    );
  if (confirm)
    return (
      <div className="flex flex-col gap-2 rounded-2xl border-2 border-border bg-accent p-3">
        <p className="text-center font-bold">{confirm === "accept" ? "Confirmer l'acceptation ?" : "Confirmer le refus ?"}</p>
        {confirm === "accept" && rapid && <ArrivalFields input={input} />}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setConfirm(null)} className="min-h-14 rounded-2xl border-2 border-foreground bg-background font-bold">Annuler</button>
          <Button
            disabled={confirm === "accept" && rapid && !input.valid}
            onClick={() => (confirm === "accept" ? onAccept(rapid ? input.arrival : undefined) : onDecline())}
            className={`min-h-14 rounded-2xl font-bold ${confirm === "accept" ? "bg-success text-success-foreground" : "border-2 border-foreground bg-background"}`}
          >
            Confirmer
          </Button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {rapid && <ArrivalFields input={input} />}
      <div className="grid grid-cols-2 gap-2">
      <Button disabled={rapid && !input.valid} onClick={() => setConfirm("accept")} className="min-h-14 rounded-2xl bg-success text-lg font-bold text-success-foreground">✅ Accepter</Button>
      <button onClick={() => setConfirm("decline")} className="min-h-14 rounded-2xl border-2 border-foreground bg-background text-lg font-bold">Refuser</button>
      </div>
    </div>
  );
}

function MissionCard({ r, onOpen, onAccept, onDecline, onOpenContract, blocked }: { r: Request; onOpen: () => void; onAccept: (arrival?: Arrival) => void; onDecline: () => void; onOpenContract?: () => void; blocked?: boolean }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border-2 border-border bg-card p-4">
      <button type="button" onClick={onOpen} className="text-left" aria-label="Voir le détail de la mission">
        <MissionInfo r={r} />
        <p className="mt-1 font-semibold text-primary underline">Voir le détail</p>
      </button>
      <MissionActions request={r} onAccept={onAccept} onDecline={onDecline} onOpenContract={onOpenContract} blocked={blocked} />
    </div>
  );
}

/* --- Compagnon : annulation d'un RDV --- */

const COMPANION_CANCEL_REASONS = [
  "Empêchement personnel",
  "Raison de santé",
  "Contretemps de dernière minute",
  "Le créneau ne correspond finalement pas à ma disponibilité",
  "Autre raison",
];


function CompanionCancelBlock({ request }: { request: Request }) {
  if (isMissionStarted(request))
    return (
      <div className="rounded-2xl border-2 border-border bg-card p-4 text-sm text-left">
        Cette mission a commencé : vous ne pouvez plus vous désister. En cas de problème, utilisez le bouton
        « Signaler un incident » plus haut sur cette page.
      </div>
    );
  return <CompanionCancelBlockInner request={request} />;
}
function CompanionCancelBlockInner({ request }: { request: Request }) {
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<"released" | "strike" | null>(null);
  const [reason, setReason] = useState("");
  const [otherDetail, setOtherDetail] = useState("");
  const inTime = canFreeCancel(request.scheduledAt);
  // Simulation : un autre compagnon est disponible sur ce créneau.
  const replacementAvailable = true;

  if (done === "released")
    return (
      <div className="rounded-2xl border-2 border-primary bg-accent p-4 text-left">
        <p className="text-sm font-bold">🔄 Mission libérée</p>
        <p className="text-sm text-muted-foreground mt-1">
          La recherche d'un autre compagnon a été relancée. La famille est prévenue par SMS.
        </p>
      </div>
    );

  if (done === "strike")
    return (
      <div className="rounded-2xl border-2 border-destructive bg-destructive/10 p-4 text-left">
        <p className="text-sm font-bold text-destructive">Rendez-vous non honoré enregistré</p>
        <p className="text-sm text-muted-foreground mt-1">
          Ce manquement est désormais visible par les familles sur votre profil.
        </p>
      </div>
    );

  return (
    <div className="text-left">
      {!confirm ? (
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="text-sm font-bold text-destructive underline"
        >
          🚫 Je ne peux pas assurer cette mission
        </button>
      ) : (
        <div className="rounded-2xl border-2 border-border bg-card p-4">
          {inTime && replacementAvailable ? (
            <>
              <p className="text-sm font-bold">Annulation possible</p>
              <p className="text-sm text-muted-foreground mt-1">
                Plus de 24 h avant le rendez-vous et un autre compagnon est disponible : la mission repart en
                recherche, sans pénalité.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-bold text-destructive">Annulation tardive</p>
              <p className="text-sm text-muted-foreground mt-1">
                {inTime
                  ? "Aucun autre compagnon n'est disponible sur ce créneau."
                  : "Il reste moins de 24 h avant le rendez-vous."}{" "}
                Ce désistement sera enregistré comme un rendez-vous non honoré, visible par les familles.
              </p>
            </>
          )}
          <label className="block text-xs font-semibold mt-3">Motif de l'annulation</label>
          <select
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value !== "Autre raison") setOtherDetail("");
            }}
            className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
          >
            <option value="">Sélectionnez un motif</option>
            {COMPANION_CANCEL_REASONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          {reason === "Autre raison" && (
            <div className="mt-2">
              <p className="text-xs text-muted-foreground">
                ⚠️ Ce texte sera visible par la famille. Restez factuel.
              </p>
              <textarea
                value={otherDetail}
                onChange={(e) => setOtherDetail(e.target.value.slice(0, 150))}
                maxLength={150}
                rows={2}
                placeholder="Précisez en quelques mots (150 caractères max)"
                className="w-full mt-1 px-3 py-2 rounded-xl border-2 border-border bg-card text-sm"
              />
              <p className="text-[11px] text-muted-foreground text-right mt-0.5">{otherDetail.length}/150</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 mt-3">
            <button
              type="button"
              onClick={() => setConfirm(false)}
              className="py-3 rounded-2xl border-2 border-border bg-card font-bold text-sm"
            >
              Je maintiens
            </button>
            <button
              type="button"
              disabled={!reason || (reason === "Autre raison" && !otherDetail.trim())}
              onClick={() => {
                if (!reason || (reason === "Autre raison" && !otherDetail.trim())) return;
                const finalReason = reason === "Autre raison" && otherDetail.trim() ? otherDetail.trim() : reason;
                const companion = request.student!;
                store.releaseRequestWithReason(request.id, companion.firstName, finalReason);
                if (inTime && replacementAvailable) {
                  setDone("released");
                } else {
                  store.recordMissedAppointment(companion.id);
                  setDone("strike");
                }
              }}
              className="py-3 rounded-2xl bg-destructive text-destructive-foreground font-bold text-sm disabled:opacity-50"
            >
              Confirmer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}


function StudentDetail({ request, onBack, blocked, onOpenContract }: { request: Request; onBack: () => void; blocked?: boolean; onOpenContract?: () => void }) {
  const accepted = request.status === "accepted";
  const [taken, setTaken] = useState(false);
  const input = useArrivalInput(request.durationHours ?? 1);
  const accept = () => {
    if (blocked) return;
    if (request.contractId && request.contractAnswerDeadline) return; // new contract still requires signature
    if (!request.scheduledAt && !input.valid) return;
    const ok = store.acceptRequest(request.id, 0, undefined, request.scheduledAt ? undefined : input.arrival);
    if (!ok) setTaken(true);
  };

  if (request.status === "cancelled") {
    const systemCancel = request.cancelledBy === "system";
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="text-6xl">🔔</div>
        <h2 className="text-2xl font-black">{systemCancel ? "Mission annulée" : "Rendez-vous annulé par la famille"}</h2>
        <p className="text-base text-muted-foreground">
          {systemCancel
            ? request.cancelCode === "out_of_hours"
              ? "Cette mission a été annulée : elle ne peut plus se terminer avant 21 h 00."
              : "Cette mission a été annulée : le particulier n'a pas répondu à temps."
            : "Ne vous déplacez pas pour cette mission."}
        </p>
        {request.cancelReason && (
          <div className="w-full bg-card rounded-2xl p-4 border-2 border-border text-left">
            <p className="text-sm text-muted-foreground">Motif indiqué par la famille</p>
            <p className="text-base font-semibold mt-1">{request.cancelReason}</p>
          </div>
        )}
        <button onClick={onBack} className="btn-huge bg-primary text-primary-foreground w-full">
          Retour aux demandes
        </button>
      </div>
    );
  }



  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-5">
      {accepted && request.demo && (
        <div className="rounded-2xl border-2 border-primary/40 bg-accent p-4 text-base font-bold">
          {TEST_MSG}
        </div>
      )}
      <button onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
      <div className="bg-card rounded-3xl p-6 border-2 border-border">
        <p className="text-sm text-muted-foreground uppercase tracking-wide font-bold">Besoin</p>
        <p className="text-2xl font-bold mt-1">{missionLabel(request.need)}</p>
        {request.durationHours != null && (
          <p className="text-base font-semibold mt-2">⏱️ Durée demandée : {request.durationHours}h</p>
        )}
        {(request.childLevel || request.childrenCount || request.escortDestination || request.otherDetail || request.childAge || (request.childAges?.length ?? 0) > 0) && (
          <div className="mt-3 bg-accent rounded-xl p-3">
            <p className="text-xs text-muted-foreground font-bold uppercase">Enfant (3 ans et +)</p>
            {request.childAge && <p className="text-base font-semibold mt-1">🎂 {request.childAge} ans</p>}
            {request.childAges && request.childAges.length > 0 && (
              <p className="text-base font-semibold mt-1">
                🎂 Enfants : {new Intl.ListFormat("fr", { style: "long", type: "conjunction" }).format(request.childAges)} ans
              </p>
            )}
            {request.childLevel && (
              <p className="text-base font-semibold mt-1">
                🎒 Niveau : {request.childLevel}{request.childClass ? ` — ${request.childClass}` : ""}
              </p>
            )}

            {request.childrenCount && <p className="text-base font-semibold mt-1">🧸 {request.childrenCount}</p>}
            {request.otherDetail && (
              <p className="text-base font-semibold mt-1">✏️ {request.otherDetail}</p>
            )}
            {request.escortDestination && (
              <p className="text-base font-semibold mt-1">🚸 {request.escortDestination}{request.escortDetail ? ` — ${request.escortDetail}` : ""}</p>
            )}
          </div>
        )}
        {request.extraInfo && (
          <div className="mt-3 bg-accent rounded-xl p-3">
            <p className="text-xs text-muted-foreground font-bold uppercase">Informations complémentaires</p>
            <p className="text-base mt-1">{request.extraInfo}</p>
          </div>
        )}
        {request.missionInfo && (
          <div className="mt-3 bg-accent rounded-xl p-3">
            <p className="text-xs text-muted-foreground font-bold uppercase">Précisions sur la mission</p>
            <p className="text-base mt-1">{request.missionInfo}</p>
          </div>
        )}

        {request.need === "Retrait ou dépôt d'un colis" && (
          <div className="mt-3 bg-accent rounded-xl p-3">
            <p className="text-xs text-muted-foreground font-bold uppercase">Colis</p>
            <p className="text-base font-semibold mt-1">⚖️ Poids : {request.parcelWeight}</p>
            <p className="text-base font-semibold mt-1">📦 Taille : {request.parcelSize}</p>
          </div>
        )}
        <p className="text-base text-muted-foreground mt-3">📍 {request.city}</p>
        {!accepted && (
          <>
            <p className="text-base font-semibold mt-1">🛣️ {maskAddress(request.address)}</p>
            <p className="text-xs text-muted-foreground mt-1">Numéro de rue masqué jusqu'à l'acceptation.</p>
          </>
        )}
        {request.scheduledAt ? (
          <div className="mt-3 bg-accent rounded-xl p-3">
            <p className="text-xs text-muted-foreground font-bold uppercase">Rendez-vous</p>
            <p className="text-base font-semibold mt-1">🗓️ {formatSchedule(request.scheduledAt)}</p>
          </div>
        ) : (
          <div className="mt-3 inline-block bg-primary/10 text-primary text-xs font-bold px-2 py-1 rounded-full">
            ☀️ Mission aujourd'hui, dès que possible
          </div>
        )}
      </div>

      {taken ? (
        <div className="rounded-2xl border-2 border-warning bg-warning/10 p-5 text-center">
          <p className="text-lg font-black">⚡ Mission déjà attribuée</p>
          <p className="text-sm text-muted-foreground mt-1">
            Cette mission vient d'être acceptée par un autre compagnon.
          </p>
          <button onClick={onBack} className="btn-huge bg-primary text-primary-foreground w-full mt-4">
            Retour aux demandes
          </button>
        </div>
      ) : !accepted ? (
        <>
          <div className="bg-accent rounded-2xl p-4 text-sm">
            Vous voyez la rue et la ville. Le <b>numéro exact</b> et le <b>téléphone de la famille</b> seront
            révélés dès que vous aurez accepté la mission.
          </div>
          {!request.scheduledAt && (
            <div className="rounded-2xl border-2 border-primary/40 bg-primary/5 p-4 text-sm">
              ☀️ <b>Mission aujourd'hui.</b> Le premier compagnon qui accepte obtient la mission ; elle disparaît
              alors chez les autres.
            </div>
          )}
          <div className="bg-card rounded-2xl p-4 border-2 border-border">
            <p className="text-xs text-muted-foreground font-bold uppercase">Rémunération</p>
            <p className="text-lg font-black mt-1">
              Salaire net horaire proposé : {formatPrice(request.salaryNetHourly ?? minHourlyNetFor(request.need))} €/h
            </p>
          </div>
          <div className="flex-1" />
          {request.contractId && request.contractAnswerDeadline ? (
            <Button onClick={onOpenContract} className="btn-huge bg-mission-violet text-background whitespace-normal">
              📄 Lire le contrat
            </Button>
          ) : (
            <>
              {!request.scheduledAt && <ArrivalFields input={input} />}
              <Button disabled={blocked || (!request.scheduledAt && !input.valid)} onClick={accept} className="btn-huge bg-success text-success-foreground whitespace-normal">
                ✅ Accepter la mission
              </Button>
            </>
          )}
          {blocked && (
            <p className="text-center text-sm font-semibold text-muted-foreground">
              Vous avez une mission en attente de confirmation du particulier.
            </p>
          )}
        </>
      ) : (

        <>
          <div className="bg-card rounded-3xl p-6 border-2 border-success">
            <p className="text-sm text-success font-bold uppercase tracking-wide">Mission acceptée</p>
            {!request.acknowledged && !request.scheduledAt && !request.demo && (
              <p className="mt-2 rounded-xl bg-warning/10 border-2 border-warning p-3 text-sm font-bold">
                ⏳ En attente de la réponse du particulier
              </p>
            )}
            <div className="mt-4">
              <p className="text-sm text-muted-foreground">Adresse</p>
              <p className="text-lg font-semibold">{request.address}</p>
            </div>
            <div className="mt-4">
              <p className="text-sm text-muted-foreground">Téléphone</p>
              <p className="text-lg font-semibold">{request.phone}</p>
            </div>
          </div>
          <a href={`tel:${request.phone}`} className="btn-huge bg-success text-success-foreground text-center">
            📞 Appeler la famille
          </a>
          <a
            href={`sms:${request.phone}`}
            className="btn-huge bg-accent text-foreground border-2 border-primary text-center"
          >
            💬 Envoyer un message au client
          </a>
          <a
            href={`https://maps.google.com/?q=${encodeURIComponent(request.address)}`}
            target="_blank"
            rel="noreferrer"
            className="btn-huge bg-primary text-primary-foreground text-center"
          >
            🗺️ Itinéraire
          </a>
          <MissionClosureBlock request={request} role="companion" />
          {!!request.scheduledAt && <CompanionCancelBlock request={request} />}
        </>
      )}
    </div>
  );
}

/* ---------------- STUDENT ENROLLMENT ---------------- */

type DocKey =
  | "idCard"
  | "idCardBack"
  | "idPassport"
  | "vitaleCard"
  | "studentCard"
  | "criminalRecord"
  | "iban"
  | "addressProof"
  | "hostAttestation"
  | "hostAddressProof"
  | "hostId";
type HousingStatus = "owner" | "hosted";
type EnrollForm = {
  firstName: string;
  lastName: string;
  birthName: string;
  address: string;
  postalCode: string;
  city: string;
  email: string;
  phone: string;
  situation: string;
  motivation: string;
  nir: string;
  housing: HousingStatus;
  idType: "id_card" | "passport" | null;
  hasCesu: boolean | null;
  cesuNumber: string;
  selfie?: File;
  selfiePreview?: string;
  docs: Partial<Record<DocKey, File>>;
};

type DocColumn =
  | "id_card_path"
  | "id_card_back_path"
  | "id_passport_path"
  | "vitale_card_path"
  | "situation_proof_path"
  | "criminal_record_path"
  | "iban_path"
  | "address_proof_path"
  | "host_attestation_path"
  | "host_address_proof_path"
  | "host_id_path";

const DOC_COLUMN: Record<DocKey, DocColumn> = {
  idCard: "id_card_path",
  idCardBack: "id_card_back_path",
  idPassport: "id_passport_path",
  vitaleCard: "vitale_card_path",
  studentCard: "situation_proof_path",
  criminalRecord: "criminal_record_path",
  iban: "iban_path",
  addressProof: "address_proof_path",
  hostAttestation: "host_attestation_path",
  hostAddressProof: "host_address_proof_path",
  hostId: "host_id_path",
};

/** Mots-clés permettant de mettre en rouge les pièces citées dans le motif du Mandataire */
const DOC_KEYWORDS: Record<DocKey, string[]> = {
  idCard: ["carte d'identité", "carte d'identite", "cni", "recto"],
  idCardBack: ["carte d'identité", "carte d'identite", "cni", "verso"],
  idPassport: ["passeport"],
  vitaleCard: ["vitale"],
  studentCard: ["situation", "étudiante", "etudiante", "contrat", "retraite", "france travail"],
  criminalRecord: ["casier", "judiciaire", "b3", "bulletin"],
  iban: ["rib", "iban", "banc"],
  addressProof: ["domicile", "adresse"],
  hostAttestation: ["attestation", "hébergement", "hebergement"],
  hostAddressProof: ["domicile de l'hébergeur", "domicile de l'hebergeur", "hébergeur", "hebergeur"],
  hostId: ["identité de l'hébergeur", "identite de l'hebergeur"],
};

/** Formate le NIR à la volée : 1 23 45 67 890 123 45 */
function formatNir(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 15);
  const groups = [1, 2, 2, 2, 3, 3, 2];
  const out: string[] = [];
  let i = 0;
  for (const g of groups) {
    if (i >= d.length) break;
    out.push(d.slice(i, i + g));
    i += g;
  }
  return out.join(" ");
}

/** Masque le NIR côté Compagnon : 1 ** ** ** *** *** ** */
function maskNir(v: string) {
  const d = v.replace(/\D/g, "");
  if (!d) return "";
  const groups = [1, 2, 2, 2, 3, 3, 2];
  let i = 0;
  const out: string[] = [];
  for (const g of groups) {
    const chunk = d.slice(i, i + g);
    if (!chunk) break;
    out.push(out.length === 0 ? chunk : "*".repeat(chunk.length));
    i += g;
  }
  return out.join(" ");
}

/** Contrôle de la clé du NIR (métropole) : clé = 97 - (13 premiers chiffres mod 97) */
function isNirValid(v: string) {
  const d = v.replace(/\D/g, "");
  if (d.length !== 15) return false;
  const body = d.slice(0, 13);
  const key = Number(d.slice(13));
  if (!/^\d{13}$/.test(body) || Number.isNaN(key)) return false;
  const expected = 97 - Number(BigInt(body) % 97n);
  return key === expected;
}

function StudentEnroll({
  session,
  app,
  loading,
  onDemo,
  onSubmitted,
}: {
  session: Session | null;
  app: CompanionApplicationRow | null;
  loading: boolean;
  onDemo: () => void;
  onSubmitted: () => void;
}) {
  const qc = useQueryClient();
  const [step, setStep] = useState<"intro" | "auth" | "form">("intro");
  const [legalChecked, setLegalChecked] = useState<Partial<Record<LegalDocumentType, boolean>>>({});
  const signDocs = useServerFn(signLegalDocuments);
  const [limitsOk, setLimitsOk] = useState(false);
  const [nirFocus, setNirFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [birth, setBirth] = useState<BirthValue>(EMPTY_BIRTH);
  const [p, setP] = useState<EnrollForm>({
    firstName: "",
    lastName: "",
    birthName: "",
    address: "",
    postalCode: "",
    city: "",
    email: "",
    phone: "",
    situation: "Étudiant(e)",
    motivation: "",
    nir: "",
    housing: "owner",
    idType: null,
    hasCesu: null,
    cesuNumber: "",
    docs: {},
  });

  // Pré-remplissage depuis le profil du compte ou la candidature existante
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      const { data: prof } = await supabase.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
      if (cancelled) return;
      setP((prev) => ({
        ...prev,
        firstName: prev.firstName || prof?.first_name || app?.first_name || "",
        lastName: prev.lastName || prof?.last_name || app?.last_name || "",
        birthName: prev.birthName || prof?.birth_name || "",
        email: prev.email || app?.email || prof?.email || session.user.email || "",
        phone: prev.phone || app?.phone || prof?.phone || "",
        address: prev.address || prof?.address_line || (!prof?.postal_code && !prof?.city ? app?.address : "") || "",
        postalCode: prev.postalCode || prof?.postal_code || "",
        city: prev.city || prof?.city || "",
        situation: app?.situation || prev.situation,
        motivation: prev.motivation || app?.motivation || "",
        nir: prev.nir || app?.nir || "",
        housing: (app?.housing_status as HousingStatus) || prev.housing,
        idType:
          prev.idType ??
          (app?.id_type === "passport" || app?.id_type === "id_card"
            ? app.id_type
            : app?.id_card_path || app?.id_card_back_path
              ? "id_card"
              : null),
        hasCesu: prev.hasCesu ?? app?.has_cesu_number ?? null,
        cesuNumber: prev.cesuNumber || app?.cesu_number || "",
      }));
      setBirth((b) => ({
        birthDate: b.birthDate || app?.birth_date || "",
        birthPlace: b.birthPlace || app?.birth_place || "",
        birthDepartment: b.birthDepartment || app?.birth_department || "",
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [session, app]);

  if (loading) {
    return <p className="flex-1 grid place-items-center text-muted-foreground">Chargement…</p>;
  }

  if ((app?.status === "changes_requested" || app?.status === "rejected") && step === "intro") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="w-full flex items-center justify-between"><AccountMenu /></div>
        <AccountStatusBanner />
        <div className="text-6xl">📝</div>
        <h2 className="text-2xl font-black">Dossier à compléter</h2>
        <p className="text-base text-muted-foreground text-left">
          Bonjour ! Votre inscription auprès de Solélia est presque finalisée. Afin de pouvoir valider votre profil et
          vous permettre de démarrer vos interventions, notre équipe a besoin de quelques ajustements sur votre dossier.
        </p>
        {app.reject_reason && (
          <div className="w-full bg-destructive/10 border-2 border-destructive/40 rounded-2xl p-4 text-left">
            <p className="text-sm font-bold text-destructive">Note de notre équipe</p>
            <p className="text-sm mt-1">{app.reject_reason}</p>
          </div>
        )}
        <p className="text-base text-muted-foreground text-left">
          Nous vous invitons à mettre à jour la ou les pièces concernées ci-après pour que nous puissions valider votre
          candidature. À très bientôt !
        </p>
        <button onClick={() => setStep("form")} className="btn-huge bg-primary text-primary-foreground">
          Mettre à jour mon dossier
        </button>
      </div>
    );
  }

  if (app?.status === "pending" && step === "intro") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 gap-5 text-center">
        <div className="w-full flex items-center justify-between"><AccountMenu /></div>
        <AccountStatusBanner />
        <div className="text-6xl">📨</div>
        <h2 className="text-2xl font-black">Dossier envoyé !</h2>
        <p className="text-base text-muted-foreground">
          Solélia vérifie vos documents. Vous serez notifié dès la validation.
        </p>
        <div className="w-full bg-card border-2 border-border rounded-2xl p-5 text-left">
          <p className="text-sm text-muted-foreground">Candidat</p>
          <p className="text-lg font-bold">{app.first_name} {app.last_name}</p>
          <p className="text-sm text-muted-foreground mt-2">Situation</p>
          <p className="text-base">{app.situation}{app.address ? ` — ${app.address}` : ""}</p>
          <p className="text-sm text-muted-foreground mt-2">Statut</p>
          <p className="text-base font-semibold text-warning-foreground">⏳ En attente de vérification</p>
        </div>
        <button onClick={() => setStep("form")} className="text-sm text-muted-foreground underline">
          Modifier ma candidature
        </button>
      </div>
    );
  }

  if (step === "auth") {
    return (
      <div className="flex-1 flex flex-col px-5 py-6 gap-4">
        <button type="button" onClick={() => setStep("intro")} className="text-base text-muted-foreground text-left">
          ← Retour
        </button>
        <AuthCard
          title="Créer mon compte Compagnon"
          subtitle="Un compte est nécessaire pour déposer votre candidature."
          initialMode="signup"
          onSuccess={() => setStep("form")}
        />
      </div>
    );
  }

  if (step === "intro") {
    return (
      <div className="flex-1 flex flex-col px-6 py-8 gap-5">
        <div className="w-full flex items-center justify-between"><AccountMenu /></div>
        <AccountStatusBanner />
        <img
          src={bandeauCompagnonAsset.url}
          alt="Solélia Accompagnement — Des missions qui s'adaptent à votre vie"
          style={{ width: "calc(100% + 3rem)", maxWidth: "none", marginLeft: "-1.5rem", marginRight: "-1.5rem" }}
          className="h-auto select-none"
          draggable={false}
        />
        <div className="text-center">
          <h2 className="text-xl font-black leading-snug text-foreground">
            Vous avez du temps libre ? Une personne a besoin de vous.
          </h2>
          <p className="mt-2 text-base leading-relaxed text-muted-foreground">
            Choisissez les missions qui vous conviennent, près de chez vous.{" "}
            <span className="font-semibold text-foreground">Rémunération visible avant d'accepter.</span>
          </p>
        </div>
        <div className="bg-card border-2 border-border rounded-2xl p-5">
          <p className="font-bold mb-3">Devenir Compagnon</p>
          <ul className="space-y-2 text-sm">
            <li>✓ Être majeur (18 ans et +)</li>
            <li>✓ Pièce d'identité valide</li>
            <li>✓ Carte Vitale (copie ou photo du recto)</li>
            <li>✓ Justificatif de domicile (ou dossier d'hébergement)</li>
            <li>✓ Extrait de casier judiciaire (bulletin n°3 de moins de 3 mois)</li>
            <li>✓ Numéro de Sécurité sociale (NIR)</li>
            <li>✓ RIB pour les paiements</li>
          </ul>
        </div>
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-left">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
            <div className="space-y-2 text-sm text-blue-900">
              <p>
                Le bulletin n°3 du casier judiciaire (datant de moins de 3 mois) est obligatoire pour valider votre inscription. La démarche est 100 % gratuite sur le site officiel du Ministère de la Justice.
              </p>
              <p className="font-medium">
                Astuce : connectez-vous avec FranceConnect pour recevoir votre extrait immédiatement.
              </p>
            </div>
          </div>
          <a
            href="https://casier-judiciaire.justice.gouv.fr/"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex w-full items-center justify-center rounded-2xl bg-blue-600 px-4 py-4 text-base font-bold text-white shadow-sm transition-all active:scale-[0.98]"
          >
            Obtenir mon casier judiciaire (Gratuit - Ministère de la Justice)
          </a>
        </div>
        <ServiceLimitsNotice />
        <div className="flex-1" />
        <button onClick={() => setStep(session ? "form" : "auth")} className="btn-huge bg-primary text-primary-foreground">
          Commencer ma candidature
        </button>
        {!session && (
          <p className="text-xs text-muted-foreground text-center -mt-2">
            Déjà un compte ?{" "}
            <button type="button" onClick={() => setStep("auth")} className="underline font-bold text-primary">
              Se connecter
            </button>
          </p>
        )}
        <button
          type="button"
          onClick={onDemo}
          className="py-4 rounded-2xl border-2 border-primary text-primary font-bold text-base"
        >
          👁️ Aperçu de l'espace Compagnon (démo)
        </button>
      </div>
    );
  }

  if (!session) {
    setStep("auth");
    return null;
  }

  const ext = (f: File) => (f.name.split(".").pop() || "bin").toLowerCase();
  const upload = async (key: string, f: File) => {
    const path = `${session.user.id}/${key}-${Date.now()}.${ext(f)}`;
    const { error } = await supabase.storage.from("companion-docs").upload(path, f, { upsert: true, contentType: f.type });
    if (error) throw new Error(`Envoi du document « ${key} » impossible : ${error.message}`);
    return path;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setShowErrors(true);
      setErr("Votre inscription ne peut pas être validée. Veuillez compléter les pièces manquantes indiquées en rouge.");
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setShowErrors(false);
    setBusy(true);
    setErr(null);
    try {
      // Preuves de signature d'abord : si l'enregistrement échoue, le dossier n'est pas validé.
      await signDocs({ data: { role: "companion", accepted: Object.keys(legalChecked).filter((k) => legalChecked[k as LegalDocumentType]) } });
      const paths: Partial<Record<(typeof DOC_COLUMN)[DocKey] | "selfie_path", string | null>> = {};
      for (const k of Object.keys(DOC_COLUMN) as DocKey[]) {
        const f = p.docs[k];
        if (f) paths[DOC_COLUMN[k]] = await upload(k, f);
      }
      if (p.selfie) paths.selfie_path = await upload("selfie", p.selfie);

      const row = {
        user_id: session.user.id,
        first_name: p.firstName.trim(),
        last_name: p.lastName.trim(),
        address: `${p.address.trim()}, ${p.postalCode.trim()} ${p.city.trim()}`,
        email: p.email.trim(),
        phone: p.phone.trim(),
        situation: p.situation,
        motivation: p.motivation.trim(),
        nir: p.nir.replace(/\D/g, ""),
        housing_status: p.housing,
        id_type: p.idType,
        has_cesu_number: p.hasCesu,
        cesu_number: p.hasCesu ? p.cesuNumber.trim() : null,
        birth_date: birth.birthDate,
        birth_place: birth.birthPlace.trim(),
        birth_department: birth.birthDepartment,
        status: "pending" as const,
        reject_reason: null,
        reviewed_at: null,
        reviewed_by: null,
        ...paths,
      };
      const profileRes = await supabase.from("profiles").upsert({
        id: session.user.id,
        first_name: p.firstName.trim(),
        last_name: p.lastName.trim(),
        birth_name: p.birthName.trim(),
        address_line: p.address.trim(),
        postal_code: p.postalCode.trim(),
        city: p.city.trim(),
      });
      if (profileRes.error) throw new Error(profileRes.error.message);
      const res = app
        ? await supabase.from("companion_applications").update(row).eq("id", app.id)
        : await supabase.from("companion_applications").insert(row);
      if (res.error) throw new Error(res.error.message);
      void qc.invalidateQueries({ queryKey: signatureStatusKey(session.user.id, "companion") });
      void qc.invalidateQueries({ queryKey: contractIdentityKey(session.user.id) });
      onSubmitted();
      setStep("intro");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Envoi impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const setDoc = (key: DocKey) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setP({ ...p, docs: { ...p.docs, [key]: f } });
  };

  const idDocs: { k: DocKey; label: string; icon: string }[] =
    p.idType === "passport"
      ? [{ k: "idPassport", label: "Passeport (page photo)", icon: "🛂" }]
      : p.idType === "id_card"
        ? [
            { k: "idCard", label: "Pièce d'identité — recto", icon: "🪪" },
            { k: "idCardBack", label: "Pièce d'identité — verso", icon: "🪪" },
          ]
        : [];
  const docs: { k: DocKey; label: string; icon: string }[] = [
    ...idDocs,
    { k: "vitaleCard", label: "Copie ou photo du recto de la carte Vitale", icon: "💳" },
    { k: "criminalRecord", label: "Casier judiciaire (B3, moins de 3 mois)", icon: "📄" },
    { k: "iban", label: "RIB", icon: "🏦" },
  ];

  const housingDocs: { k: DocKey; label: string; icon: string }[] =
    p.housing === "owner"
      ? [{ k: "addressProof", label: "Justificatif de domicile (moins de 3 mois)", icon: "🏠" }]
      : [
          { k: "hostAttestation", label: "Attestation d'hébergement sur l'honneur (datée et signée)", icon: "✍️" },
          { k: "hostAddressProof", label: "Justificatif de domicile de l'hébergeur (moins de 3 mois)", icon: "🏠" },
          { k: "hostId", label: "Pièce d'identité de l'hébergeur", icon: "🪪" },
        ];

  // Un document déjà transmis lors d'une candidature précédente reste valable
  const hasDoc = (k: DocKey) => !!p.docs[k] || !!app?.[DOC_COLUMN[k]];
  const motif =
    app?.status === "changes_requested" || app?.status === "rejected" ? (app.reject_reason ?? "").toLowerCase() : "";
  const flagged = (k: DocKey) => !!motif && !p.docs[k] && DOC_KEYWORDS[k].some((w) => motif.includes(w));
  const hasSelfie = !!p.selfie || !!app?.selfie_path;
  const allDocs = [...docs, ...housingDocs].every((d) => hasDoc(d.k));
  const nirDigits = p.nir.replace(/\D/g, "");
  const nirLenOk = nirDigits.length === 15;
  const nirKeyOk = isNirValid(nirDigits);
  const nirOk = nirLenOk && nirKeyOk;
  const cesuOk = p.hasCesu === false || (p.hasCesu === true && !!p.cesuNumber.trim());
  const valid = Boolean(
    p.firstName.trim() &&
      p.lastName.trim() &&
      p.birthName.trim() &&
      p.address.trim() &&
      p.postalCode.trim() &&
      p.city.trim() &&
      p.email.trim() &&
      p.phone.trim() &&
      p.situation &&
      nirOk &&
      p.idType !== null &&
      cesuOk &&
      isBirthComplete(birth) &&
      hasSelfie &&
      allDocs &&
      allRequiredChecked("companion", legalChecked) &&
      limitsOk,
  );

  // Bordure rouge + message sous les éléments manquants après un clic sur « Envoyer »
  const bad = (ok: boolean) => showErrors && !ok;
  const errCls = (ok: boolean) => (bad(ok) ? " border-destructive bg-destructive/5" : "");
  const Missing = ({ ok, text }: { ok: boolean; text: string }) =>
    bad(ok) ? <p className="text-xs text-destructive font-semibold mt-1">{text}</p> : null;

  const setSelfie = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () =>
      setP({ ...p, selfie: f, selfiePreview: typeof reader.result === "string" ? reader.result : undefined });
    reader.readAsDataURL(f);
  };

  const field = "px-4 py-3 rounded-2xl border-2 border-border bg-card focus:border-primary outline-none";

  return (
    <form onSubmit={submit} className="flex-1 flex flex-col px-5 py-6 gap-4">
      <button type="button" onClick={() => setStep("intro")} className="text-base text-muted-foreground text-left">
        ← Retour
      </button>
      <h2 className="text-xl font-black">Ma candidature</h2>
      <p className="text-xs text-muted-foreground -mt-2">Connecté en tant que {session.user.email}</p>

      {showErrors && !valid && (
        <div className="rounded-2xl border-2 border-destructive bg-destructive/10 p-3">
          <p className="text-sm font-bold text-destructive">
            Votre inscription ne peut pas être validée. Veuillez compléter les pièces manquantes indiquées en rouge.
          </p>
        </div>
      )}

      <IdentityNames inputClass={field} showErrors={showErrors} validateBirthName
        value={{ firstName: p.firstName, lastName: p.lastName, birthName: p.birthName }}
        onChange={(names) => setP((prev) => ({ ...prev, ...names }))} />
      <div className="flex flex-col">
        <input aria-label="Rue (n° et rue)" placeholder="Rue (n° et rue)" value={p.address} onChange={(e) => setP({ ...p, address: e.target.value })} className={field + errCls(!!p.address.trim())} />
        <Missing ok={!!p.address.trim()} text="Champ obligatoire" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0 flex flex-col">
          <input aria-label="Code postal" placeholder="Code postal" inputMode="numeric" value={p.postalCode} onChange={(e) => setP({ ...p, postalCode: e.target.value })} className={field + " w-full min-w-0" + errCls(!!p.postalCode.trim())} />
          <Missing ok={!!p.postalCode.trim()} text="Champ obligatoire" />
        </div>
        <div className="min-w-0 flex flex-col">
          <input aria-label="Ville" placeholder="Ville" value={p.city} onChange={(e) => setP({ ...p, city: e.target.value })} className={field + " w-full min-w-0" + errCls(!!p.city.trim())} />
          <Missing ok={!!p.city.trim()} text="Champ obligatoire" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Si un contrat de travail est nécessaire avec un particulier, votre nom, votre adresse, votre numéro de Sécurité sociale et votre numéro CESU y figureront et seront communiqués au particulier qui vous emploie.
      </p>
      <div className="flex flex-col">
        <input type="email" placeholder="Email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} className={field + errCls(!!p.email.trim())} />
        <Missing ok={!!p.email.trim()} text="Champ obligatoire" />
      </div>
      <div className="flex flex-col">
        <input type="tel" placeholder="Téléphone" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} className={field + errCls(!!p.phone.trim())} />
        <Missing ok={!!p.phone.trim()} text="Champ obligatoire" />
      </div>
      <div>
        <p className="font-bold mb-2 text-sm">Votre situation</p>
        <div className="grid grid-cols-2 gap-2">
          {["Étudiant(e)", "Salarié(e)", "Indépendant(e)", "Retraité(e)", "En recherche d'emploi", "Autre"].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setP({ ...p, situation: s })}
              className={`py-3 px-2 rounded-2xl border-2 text-sm font-bold transition-all ${
                p.situation === s ? "border-primary bg-accent" : bad(!!p.situation) ? "border-destructive bg-destructive/5" : "border-border bg-card"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <Missing ok={!!p.situation} text="Sélection obligatoire" />
      </div>
      <textarea placeholder="Pourquoi voulez-vous rejoindre Solélia ?" value={p.motivation} onChange={(e) => setP({ ...p, motivation: e.target.value })} rows={3} className={field + " resize-none"} />

      <div>
        <p className="font-bold mb-2 text-sm">Numéro de Sécurité sociale (NIR — 15 chiffres)</p>
        <input
          inputMode="numeric"
          autoComplete="off"
          placeholder="1 23 45 67 890 123 45"
          value={nirFocus ? p.nir : maskNir(p.nir)}
          onFocus={() => setNirFocus(true)}
          onBlur={() => setNirFocus(false)}
          onChange={(e) => setP({ ...p, nir: formatNir(e.target.value) })}
          className={field + " w-full tracking-wider" + errCls(nirOk)}
        />
        <p className="text-xs text-muted-foreground mt-2">
          🔒 Ce numéro est strictement conservé pour établir vos déclarations administratives et contrats auprès de
          l'URSSAF.
        </p>
        <p className="text-xs text-muted-foreground mt-1">Si un contrat de travail est nécessaire, il y figurera.</p>
        {!nirLenOk && nirDigits.length > 0 && (
          <p className="text-xs text-destructive mt-1">Le NIR doit comporter 15 chiffres.</p>
        )}
        {nirLenOk && !nirKeyOk && (
          <p className="text-xs text-destructive font-semibold mt-1">Numéro de Sécurité sociale invalide (erreur de saisie).</p>
        )}
        <Missing ok={nirOk || nirDigits.length > 0} text="Champ obligatoire" />
      </div>

      <BirthFields value={birth} onChange={setBirth} inputCls={field + " w-full"} showErrors={showErrors} />

      <div>
        <YesNoChoice
          label="Avez-vous un numéro CESU ?"
          value={p.hasCesu}
          onChange={(v) => setP({ ...p, hasCesu: v, cesuNumber: v ? p.cesuNumber : "" })}
          invalid={bad(p.hasCesu !== null)}
        />
        <Missing ok={p.hasCesu !== null} text="Sélection obligatoire" />
        {p.hasCesu === true && (
          <div className="mt-2">
            <input
              placeholder="Numéro CESU"
              autoComplete="off"
              value={p.cesuNumber}
              onChange={(e) => setP({ ...p, cesuNumber: e.target.value })}
              className={field + " w-full" + errCls(!!p.cesuNumber.trim())}
            />
            <Missing ok={!!p.cesuNumber.trim()} text="Champ obligatoire" />
          </div>
        )}
      </div>

      <div>
        <p className="font-bold mb-2 text-sm">Quel est votre statut d'occupation ?</p>
        <div className="flex flex-col gap-2">
          {(
            [
              { v: "owner", label: "Je suis titulaire du logement" },
              { v: "hosted", label: "Je suis hébergé(e) par un tiers / mes parents" },
            ] as const
          ).map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => setP({ ...p, housing: o.v })}
              className={`py-3 px-4 rounded-2xl border-2 text-sm font-bold text-left transition-all ${
                p.housing === o.v ? "border-primary bg-accent" : "border-border bg-card"
              }`}
            >
              {p.housing === o.v ? "● " : "○ "}
              {o.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2">
        <p className="font-bold mb-2">Photo / Selfie</p>
        <p className="text-xs text-muted-foreground mb-2">
          Cette photo sera montrée à la famille pour qu'elle vous reconnaisse à la porte. Visage bien visible, sans lunettes de soleil ni casquette.
        </p>
        <label className={`flex items-center gap-4 p-3 rounded-2xl border-2 cursor-pointer ${hasSelfie ? "border-success bg-success/5" : bad(hasSelfie) ? "border-destructive bg-destructive/5" : "border-border bg-card"}`}>
          {p.selfiePreview ? (
            <img src={p.selfiePreview} alt="Selfie" className="h-16 w-16 rounded-full object-cover" />
          ) : (
            <span className="h-16 w-16 rounded-full bg-muted grid place-items-center text-2xl">{hasSelfie ? "✅" : "📸"}</span>
          )}
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm">{hasSelfie ? "Photo enregistrée" : "Prendre un selfie"}</p>
            <p className="text-xs text-muted-foreground">{hasSelfie ? "Appuyez pour changer" : "Utilise la caméra frontale"}</p>
          </div>
          <input type="file" accept="image/*" capture="user" className="hidden" onChange={setSelfie} />
        </label>
        <Missing ok={hasSelfie} text="Photo obligatoire" />
      </div>

      <div className="mt-2">
        <p className="font-bold mb-2">Documents à fournir</p>
        <div className="mb-3">
          <p className="text-sm font-bold mb-2">Pièce d'identité : quel document ?</p>
          <div className="grid grid-cols-2 gap-2">
            {([
              ["id_card", "Carte d'identité"],
              ["passport", "Passeport"],
            ] as const).map(([v, l]) => (
              <label
                key={v}
                className={`flex items-center gap-2 py-3 px-3 rounded-2xl border-2 cursor-pointer text-sm font-bold ${
                  p.idType === v
                    ? "border-primary bg-accent"
                    : bad(p.idType !== null) ||
                        (!!motif && p.idType === null && DOC_KEYWORDS[v === "passport" ? "idPassport" : "idCard"].some((w) => motif.includes(w)))
                      ? "border-destructive bg-destructive/5"
                      : "border-border bg-card"
                }`}
              >
                <input
                  type="checkbox"
                  checked={p.idType === v}
                  onChange={() => setP({ ...p, idType: v })}
                  className="accent-primary w-4 h-4"
                />
                {l}
              </label>
            ))}
          </div>
          <Missing ok={p.idType !== null} text="Choisissez le type de pièce d'identité" />
        </div>
        <div className="flex flex-col gap-2">
          {[...docs, ...housingDocs].map((d) => (
            <div key={d.k}>
              <label className={`flex items-center gap-3 p-3 rounded-2xl border-2 cursor-pointer ${flagged(d.k) || bad(hasDoc(d.k)) ? "border-destructive bg-destructive/5" : hasDoc(d.k) ? "border-success bg-success/5" : "border-border bg-card"}`}>
                <span className="text-2xl">{d.icon}</span>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm">{d.label}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {p.docs[d.k] ? `✓ ${p.docs[d.k]!.name}` : hasDoc(d.k) ? "✓ Document déjà transmis" : "Aucun fichier"}
                  </p>
                </div>
                <span className="text-xs font-bold text-primary">{hasDoc(d.k) ? "Modifier" : "Ajouter"}</span>
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={setDoc(d.k)} />
              </label>
              <Missing ok={hasDoc(d.k)} text="Pièce justificative obligatoire" />
              {flagged(d.k) && (
                <p className="text-xs font-bold text-destructive mt-1">Pièce à mettre à jour selon la note de l'équipe</p>
              )}
            </div>
          ))}
        </div>
      </div>

      <ServiceLimitsNotice className={bad(limitsOk) ? "border-destructive bg-destructive/5" : ""}>
        <label className="mt-3 flex items-start gap-2 text-sm font-bold cursor-pointer">
          <input
            type="checkbox"
            checked={limitsOk}
            onChange={(e) => setLimitsOk(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
          />
          Je certifie avoir pris connaissance des services non autorisés.
        </label>
        <Missing ok={limitsOk} text="Cette confirmation est obligatoire pour envoyer votre candidature." />
      </ServiceLimitsNotice>

      <LegalSignatureBlock role="companion" checked={legalChecked} onChange={setLegalChecked} showErrors={showErrors} />

      {err && <p className="text-sm text-destructive text-center font-semibold">{err}</p>}
      <button type="submit" disabled={busy} className="btn-huge bg-primary text-primary-foreground disabled:opacity-50 mt-2">
        {busy ? "Envoi en cours…" : "Envoyer ma candidature"}
      </button>
      <p className="text-xs text-muted-foreground text-center">🔒 Vos documents sont stockés de façon privée et consultés uniquement par Solélia.</p>
    </form>
  );
}

function AttestationFiscaleBlock({
  holderName,
  holderEmail,
  orders,
  currentYear,
}: {
  holderName: string;
  holderEmail: string;
  orders: Order[];
  currentYear: number;
}) {
  const [generating, setGenerating] = useState(false);
  const yearOrders = orders.filter((o) => new Date(o.date).getFullYear() === currentYear);
  const feesYear = yearOrders.reduce((s, o) => s + o.serviceFee, 0);

  const downloadPdf = async () => {
    setGenerating(true);
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();
      doc.setFontSize(18);
      doc.text("Solélia Accompagnement", 20, 20);
      doc.setFontSize(14);
      doc.text(`Attestation fiscale — frais de service ${currentYear}`, 20, 34);
      doc.setFontSize(11);
      doc.text(`Titulaire : ${holderName}`, 20, 50);
      doc.text(`Email : ${holderEmail}`, 20, 58);
      doc.text(`Nombre de missions : ${yearOrders.length}`, 20, 72);
      doc.text(`Total des frais de service réglés : ${formatPrice(feesYear)} EUR`, 20, 80);
      doc.text(`Numéro de déclaration SAP : ${SAP_DECLARATION_NUMBER}`, 20, 88);
      doc.setFontSize(9);
      doc.text(
        "Ces frais de service ouvrent droit à un crédit d'impôt de 50 % au titre des services à la personne.",
        20,
        100,
      );
      doc.save(`solelia-attestation-fiscale-${currentYear}.pdf`);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="bg-card border-2 border-border rounded-2xl p-4">
      <p className="text-sm font-bold">🧾 Attestation fiscale — frais de service Solélia</p>
      <p className="text-xs text-muted-foreground mt-2">
        Année {currentYear} : <b className="text-foreground">{yearOrders.length} mission(s)</b> ·{" "}
        <b className="text-foreground">{formatPrice(feesYear)} €</b> de frais de service réglés.
      </p>
      {sapDeclarationActive && (
        <>
          <p className="text-xs text-muted-foreground mt-2">
            Ces frais de service ouvrent droit à un crédit d'impôt de 50 %. Une attestation fiscale annuelle vous sera
            transmise avant fin février.
          </p>
          <button
            type="button"
            onClick={downloadPdf}
            disabled={generating}
            className="mt-3 w-full py-3 rounded-2xl border-2 border-primary text-primary font-bold text-sm disabled:opacity-50"
          >
            {generating ? "Génération…" : "📄 Télécharger l'attestation (PDF)"}
          </button>
        </>
      )}
    </div>
  );
}

/** Écran bloquant tant que le dossier Particulier est incomplet. */
function SignDocumentsForm({ role, userId }: { role: "client" | "companion"; userId: string }) {
  const qc = useQueryClient();
  const signDocs = useServerFn(signLegalDocuments);
  const [checked, setChecked] = useState<Partial<Record<LegalDocumentType, boolean>>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!allRequiredChecked(role, checked)) { setShowErrors(true); return; }
    setBusy(true); setErr(null);
    try {
      await signDocs({ data: { role, accepted: Object.keys(checked).filter((k) => checked[k as LegalDocumentType]) } });
      await qc.invalidateQueries({ queryKey: signatureStatusKey(userId, role) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Signature impossible. Réessayez.");
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-3">
      <LegalSignatureBlock role={role} checked={checked} onChange={setChecked} showErrors={showErrors} />
      {err && <p className="text-sm font-bold text-destructive">{err}</p>}
      <button type="button" disabled={busy} onClick={submit} className="py-4 rounded-2xl bg-primary text-primary-foreground font-black disabled:opacity-60">
        {busy ? "Enregistrement…" : "Signer les documents"}
      </button>
    </div>
  );
}

function FinalizeDossierScreen({ items, signaturesMissing, userId }: { items: { key: string; label: string; ok: boolean; note?: string }[]; signaturesMissing: boolean; userId: string }) {
  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-4">
      <div className="w-full flex items-center justify-between"><AccountMenu /></div>
      <AccountStatusBanner />
      <div className="text-center">
        <h2 className="text-2xl font-black">Finalisez votre dossier</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Ces éléments sont obligatoires pour utiliser votre compte Solélia.
        </p>
      </div>
      <section className="rounded-2xl border-2 border-border bg-card p-4">
        <p className="text-sm font-black mb-2">Éléments requis</p>
        <ul className="flex flex-col gap-1.5">
          {[...items, { key: "signatures", label: "Signature des documents", ok: !signaturesMissing }].map((i: { key: string; label: string; ok: boolean; note?: string }) => (
            <li key={i.key} className={`text-sm font-bold ${i.ok ? "text-success" : "text-destructive"}`}>
              {i.ok ? "✓" : "✗"} {i.label}
              {i.note && <span className="block text-xs font-semibold">{i.note}</span>}
            </li>
          ))}
        </ul>
      </section>
      <AccountInfoPanel familyFields defaultOpen showErrors />
      <ClientDocumentsPanel />
      {signaturesMissing && <SignDocumentsForm role="client" userId={userId} />}
      <button
        type="button"
        onClick={() => { if (confirm("Se déconnecter de votre compte ?")) supabase.auth.signOut(); }}
        className="py-3 rounded-2xl border-2 border-border font-bold text-muted-foreground"
      >
        Se déconnecter
      </button>
    </div>
  );
}

function FamilyAccountScreen({ onBack }: { onBack: () => void }) {
  const { session, loading: sessionLoading } = useSession();
  const orders = useFamilyOrders();
  const [showYear, setShowYear] = useState<number | null>(null);
  const [profile, setProfile] = useState<{
    first_name: string;
    last_name: string;
    email: string;
  } | null>(null);

  // Charge le profil Supabase et migre l'ancien compte local si présent.
  useEffect(() => {
    if (!session) return;
    const userId = session.user.id;
    let cancelled = false;
    (async () => {
      await migrateLegacyFamilyAccount(userId);
      const { data } = await supabase
        .from("profiles")
        .select("first_name,last_name,email")
        .eq("id", userId)
        .maybeSingle();
      if (!cancelled && data) setProfile(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user.id]);

  if (sessionLoading) {
    return (
      <div className="flex-1 flex flex-col px-5 py-6 gap-4">
        <button onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
        <p className="text-center text-muted-foreground py-10">Chargement…</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex-1 flex flex-col px-5 py-6 gap-4">
        <button onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
        <AuthCard
          title="Mon espace Solélia"
          subtitle="Particuliers"
          familyFields
          onSuccess={() => {
            /* la session met à jour la vue automatiquement */
          }}
        />
      </div>
    );
  }

  const displayName = profile
    ? `${profile.first_name} ${profile.last_name}`.trim()
    : "";
  const displayEmail = profile?.email || session.user.email || "";

  // Aggregate orders by year
  const byYear = new Map<number, Order[]>();
  for (const o of orders) {
    const y = new Date(o.date).getFullYear();
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y)!.push(o);
  }
  const years = Array.from(byYear.keys()).sort((a, b) => b - a);

  if (showYear !== null) {
    const yearOrders = byYear.get(showYear) ?? [];
    const feesYear = yearOrders.reduce((s, o) => s + o.serviceFee, 0);
    return (
      <div className="flex-1 flex flex-col px-5 py-6 gap-4">
        <button onClick={() => setShowYear(null)} className="text-base text-muted-foreground text-left">← Retour au compte</button>
        <div>
          <h2 className="text-2xl font-black">Missions {showYear}</h2>
          <p className="text-sm text-muted-foreground mt-1">Frais de service réglés sur Solélia</p>
        </div>
        <div className="bg-card rounded-2xl p-5 border-2 border-border">
          <p className="text-sm text-muted-foreground">Titulaire</p>
          <p className="text-lg font-bold">{displayName || displayEmail}</p>
          <p className="text-xs text-muted-foreground mt-1">{displayEmail}</p>
        </div>
        <div className="bg-success/10 border-2 border-success/40 rounded-2xl p-5">
          <div className="flex justify-between text-base">
            <span className="text-muted-foreground">Frais de service en {showYear}</span>
            <span className="font-black">{formatPrice(feesYear)} €</span>
          </div>
          <div className="flex justify-between text-base mt-2">
            <span className="text-muted-foreground">Nombre de missions</span>
            <span className="font-semibold">{yearOrders.length}</span>
          </div>
          <div className="h-px bg-success/30 my-3" />
          <p className="text-sm font-bold">Votre attestation fiscale officielle est délivrée par l'URSSAF.</p>
        </div>
        <div>
          <p className="font-bold mb-2">Détail des missions</p>
          <div className="flex flex-col gap-2">
            {yearOrders.map((o) => (
              <div key={o.id} className="bg-card rounded-xl p-3 border-2 border-border text-sm">
                <div className="flex justify-between font-semibold">
                  <span>{o.need}</span>
                  <span>{formatPrice(o.serviceFee)} €</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {new Date(o.date).toLocaleDateString("fr-FR")} · {o.address}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Salaire net retenu : {formatPrice(o.salaireNetHoraire)} €/h · {o.hours}h ·{" "}
                  {o.cesuActive ? "CESU+ Avance Immédiate" : "Salaire réglé sur place"}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const totalAll = orders.reduce((s, o) => s + o.serviceFee, 0);
  const currentYear = new Date().getFullYear();

  return (
    <div className="flex-1 flex flex-col px-5 py-6 gap-4">
      <button onClick={onBack} className="text-base text-muted-foreground text-left">← Retour</button>
      <div className="bg-card rounded-3xl p-5 border-2 border-border flex items-center gap-4">
        <div className="h-14 w-14 rounded-full bg-primary text-primary-foreground grid place-items-center text-2xl font-black">
          {(displayName || displayEmail).slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0">
          <p className="text-lg font-bold truncate">{displayName || "Mon compte"}</p>
          <p className="text-xs text-muted-foreground truncate">{displayEmail}</p>
        </div>
      </div>

      <AccountInfoPanel familyFields />

      <ClientDocumentsPanel />

      <div className="bg-success/10 border-2 border-success/40 rounded-2xl p-4">
        <p className="text-sm font-bold text-success">🇫🇷 Services à la personne</p>
        <p className="text-xs text-muted-foreground mt-1">
          Frais de service réglés : <b className="text-foreground">{formatPrice(totalAll)} €</b>
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          Votre attestation fiscale officielle est délivrée par l'URSSAF.
        </p>
      </div>

      <AttestationFiscaleBlock
        holderName={displayName || displayEmail}
        holderEmail={displayEmail}
        orders={orders}
        currentYear={currentYear}
      />

      <div>
        <p className="font-bold mb-2">📊 Historique par année</p>
        {years.length === 0 ? (
          <div className="bg-card rounded-2xl p-4 border-2 border-border text-sm text-muted-foreground text-center">
            Vous n'avez pas encore de commande.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {years.map((y) => {
              const yOrders = byYear.get(y)!;
              const total = yOrders.reduce((s, o) => s + o.serviceFee, 0);
              return (
                <button
                  key={y}
                  onClick={() => setShowYear(y)}
                  className="text-left bg-card rounded-2xl p-4 border-2 border-border hover:border-primary"
                >
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="font-bold">Année {y}</p>
                      <p className="text-xs text-muted-foreground">{yOrders.length} mission(s) · {formatPrice(total)} €</p>
                    </div>
                    <span className="text-sm font-bold text-primary">Voir →</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <p className="font-bold mb-2">🗂️ Historique des commandes</p>
        {orders.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">Aucune commande pour le moment.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {orders.map((o) => (
              <div key={o.id} className="bg-card rounded-2xl p-4 border-2 border-border">
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                    <p className="font-bold">{o.need}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {new Date(o.date).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 truncate">📍 {o.address}</p>
                    {o.studentName && <p className="text-xs mt-1">🤝 {o.studentName}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-black">{formatPrice(o.serviceFee)} €</p>
                    <p className="text-[11px] text-muted-foreground">frais de service</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <button
        onClick={() => { if (confirm("Se déconnecter de votre compte ?")) supabase.auth.signOut(); }}
        className="text-sm text-muted-foreground underline mt-2"
      >
        Se déconnecter
      </button>
    </div>
  );
}

