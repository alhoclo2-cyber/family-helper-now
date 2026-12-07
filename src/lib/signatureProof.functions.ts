import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SIGNUP_DOCUMENT_VERSION } from "./signatureProof";

/** Signature du Mandat (Famille) ou de l'Autorisation (Compagnon) : une preuve par version. */
export const recordPlatformSignature = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ documentType: z.enum(["mandat_famille", "autorisation_compagnon"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const version = SIGNUP_DOCUMENT_VERSION[data.documentType];
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await supabaseAdmin
      .from("signature_proofs")
      .select("id")
      .eq("user_id", context.userId)
      .eq("document_type", data.documentType)
      .eq("document_version", version)
      .limit(1);
    if (existing && existing.length > 0) return { ok: true as const };
    const { recordSignatureProof } = await import("./signatureProof.server");
    await recordSignatureProof({ user_id: context.userId, document_type: data.documentType, document_version: version });
    return { ok: true as const };
  });
