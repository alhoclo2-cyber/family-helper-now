/** Preuves de signature : types et versions partagés navigateur / serveur. */
export type SignatureDocumentType = "mandat_famille" | "autorisation_compagnon" | "contrat_travail";
export const MANDAT_FAMILLE_VERSION = "v1";
export const AUTORISATION_COMPAGNON_VERSION = "v1";
export const SIGNUP_DOCUMENT_VERSION: Record<"mandat_famille" | "autorisation_compagnon", string> = {
  mandat_famille: MANDAT_FAMILLE_VERSION,
  autorisation_compagnon: AUTORISATION_COMPAGNON_VERSION,
};
