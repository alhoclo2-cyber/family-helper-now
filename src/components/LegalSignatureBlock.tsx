import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LEGAL_DOCUMENTS, OPTIONAL_DOCUMENTS, ROLE_DOCUMENTS, type LegalDocumentType, type LegalRole } from "@/lib/legalDocuments";
import { getSignatureStatus } from "@/lib/signatureProof.functions";

export const signatureStatusKey = (userId: string | undefined, role: LegalRole) => ["signature-status", userId, role] as const;

/** Statut serveur des signatures de la version en vigueur. */
export function useSignatureStatus(userId: string | undefined, role: LegalRole, enabled = true) {
  const fetchStatus = useServerFn(getSignatureStatus);
  return useQuery({
    queryKey: signatureStatusKey(userId, role),
    queryFn: () => fetchStatus({ data: { role } }),
    enabled: !!userId && enabled,
    staleTime: 60_000,
  });
}

export function allRequiredChecked(role: LegalRole, checked: Partial<Record<LegalDocumentType, boolean>>) {
  return ROLE_DOCUMENTS[role].every((t) => OPTIONAL_DOCUMENTS.includes(t) || checked[t]);
}

export function LegalSignatureBlock({
  role,
  checked,
  onChange,
  showErrors = false,
}: {
  role: LegalRole;
  checked: Partial<Record<LegalDocumentType, boolean>>;
  onChange: (next: Partial<Record<LegalDocumentType, boolean>>) => void;
  showErrors?: boolean;
}) {
  const [open, setOpen] = useState<LegalDocumentType | null>(null);
  return (
    <section className="w-full rounded-2xl border-2 border-border bg-card p-4 text-left">
      <p className="text-sm font-black mb-1">✍️ Signature des documents</p>
      <p className="text-xs text-muted-foreground mb-3">Lisez chaque document puis cochez la case correspondante.</p>
      <div className="flex flex-col gap-3">
        {ROLE_DOCUMENTS[role].map((t) => {
          const doc = LEGAL_DOCUMENTS[t];
          const optional = OPTIONAL_DOCUMENTS.includes(t);
          const missing = showErrors && !optional && !checked[t];
          return (
            <div key={t} className={`rounded-xl border-2 p-3 ${missing ? "border-destructive bg-destructive/5" : "border-border"}`}>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <p className="min-w-0 text-sm font-bold">{doc.title}</p>
                <button type="button" onClick={() => setOpen(open === t ? null : t)} className="shrink-0 rounded-xl border-2 border-primary px-3 py-1 text-xs font-bold text-primary">
                  {open === t ? "Fermer" : "Lire"}
                </button>
              </div>
              {open === t && (
                <div className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
                  {doc.text}
                  <p className="mt-2 text-muted-foreground">Version : {doc.version}</p>
                </div>
              )}
              <label className="mt-2 flex items-start gap-3 text-sm">
                <input type="checkbox" checked={!!checked[t]} onChange={(e) => onChange({ ...checked, [t]: e.target.checked })} className="mt-1 h-5 w-5 shrink-0" />
                <span>{doc.checkboxLabel}</span>
              </label>
              {missing && <p className="mt-1 text-xs font-bold text-destructive">Case obligatoire</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
