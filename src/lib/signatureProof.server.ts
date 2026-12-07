import { getRequestHeader } from "@tanstack/react-start/server";
import type { SignatureDocumentType } from "./signatureProof";

/** IP de connexion lue uniquement dans les en-têtes de la requête ; null si introuvable. */
export function readClientIp(): string | null {
  try {
    const fwd = getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd.slice(0, 64);
    const cf = getRequestHeader("cf-connecting-ip")?.trim();
    return cf ? cf.slice(0, 64) : null;
  } catch {
    return null;
  }
}

/**
 * Enregistre une preuve dans signature_proofs (service_role). Ne bloque jamais la signature :
 * une erreur est seulement journalisée côté serveur. L'IP n'est jamais écrite dans contract_signature_log.
 */
export async function recordSignatureProof(row: {
  user_id: string;
  document_type: SignatureDocumentType;
  document_version: string;
  contract_id?: string | null;
  document_hash?: string | null;
  event?: string;
}): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("signature_proofs").insert({
      ...row,
      event: row.event ?? "signed",
      ip_address: readClientIp(),
    });
    if (error) console.error("signature_proofs insert failed", error.message);
  } catch (e) {
    console.error("signature_proofs insert failed", e);
  }
}
