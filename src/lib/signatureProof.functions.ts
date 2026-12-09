import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LEGAL_DOCUMENTS, ROLE_DOCUMENTS, missingSignatures, requiredDocuments, type LegalDocumentType } from "./legalDocuments";

const roleSchema = z.enum(["client", "companion"]);

async function readSigned(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("signature_proofs")
    .select("document_type, document_version")
    .eq("user_id", userId);
  if (error) throw new Error("Lecture des signatures impossible.");
  return data ?? [];
}

/** Documents obligatoires non signés dans leur version en vigueur (contrôle serveur). */
export const getSignatureStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ role: roleSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const signed = await readSigned(context.userId);
    return { missing: missingSignatures(data.role, signed) };
  });

/**
 * Enregistre une preuve par case cochée (version lue dans legalDocuments.ts, date et IP côté serveur).
 * Échoue si une case obligatoire manque ou si l'enregistrement échoue : le dossier n'est alors pas validé.
 */
export const signLegalDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ role: roleSchema, accepted: z.array(z.string()).max(10) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const allowed = ROLE_DOCUMENTS[data.role];
    const accepted = allowed.filter((t) => data.accepted.includes(t));
    const missing = requiredDocuments(data.role).filter((t) => !accepted.includes(t));
    if (missing.length > 0) throw new Error("Toutes les cases obligatoires doivent être cochées.");
    const signed = await readSigned(context.userId);
    const toInsert = accepted.filter(
      (t: LegalDocumentType) =>
        !signed.some((s) => s.document_type === t && s.document_version === LEGAL_DOCUMENTS[t].version),
    );
    if (toInsert.length > 0) {
      const { readClientIp } = await import("./signatureProof.server");
      const ip = readClientIp();
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.from("signature_proofs").insert(
        toInsert.map((t) => ({
          user_id: context.userId,
          document_type: t,
          document_version: LEGAL_DOCUMENTS[t].version,
          event: "signed",
          ip_address: ip,
        })),
      );
      if (error) {
        console.error("signature_proofs insert failed", error.message);
        throw new Error("Enregistrement de la signature impossible. Réessayez.");
      }
    }
    return { ok: true as const };
  });
