/**
 * Documents juridiques signés à l'inscription : seule source des textes, versions et libellés.
 * Remplacer un texte = changer ce fichier (et sa version) ; tout l'affichage et l'enregistrement le lisent.
 */
export type LegalDocumentType =
  | "cgu_cgv"
  | "mandat_famille"
  | "demarrage_anticipe"
  | "autorisation_compagnon"
  | "politique_confidentialite";

export type LegalRole = "client" | "companion";

export const CGU_CGV_VERSION = "provisoire-0";
export const MANDAT_FAMILLE_VERSION = "provisoire-0";
export const DEMARRAGE_ANTICIPE_VERSION = "provisoire-0";
export const AUTORISATION_COMPAGNON_VERSION = "provisoire-0";
export const POLITIQUE_CONFIDENTIALITE_VERSION = "provisoire-0";

export type LegalDocument = {
  type: LegalDocumentType;
  version: string;
  title: string;
  text: string;
  checkboxLabel: string;
};

export const LEGAL_DOCUMENTS: Record<LegalDocumentType, LegalDocument> = {
  cgu_cgv: {
    type: "cgu_cgv",
    version: CGU_CGV_VERSION,
    title: "Conditions Générales d'Utilisation et de Vente",
    text: "[TEXTE À INSÉRER]",
    checkboxLabel: "J'accepte les CGU-CGV.",
  },
  mandat_famille: {
    type: "mandat_famille",
    version: MANDAT_FAMILLE_VERSION,
    title: "Mandat",
    text: "[TEXTE À INSÉRER]",
    checkboxLabel: "Je signe le Mandat.",
  },
  demarrage_anticipe: {
    type: "demarrage_anticipe",
    version: DEMARRAGE_ANTICIPE_VERSION,
    title: "Démarrage avant la fin du délai de rétractation",
    text: "[TEXTE À INSÉRER]",
    checkboxLabel: "Je demande le démarrage avant la fin du délai de rétractation (facultatif).",
  },
  autorisation_compagnon: {
    type: "autorisation_compagnon",
    version: AUTORISATION_COMPAGNON_VERSION,
    title: "Autorisation du Compagnon",
    text: "[TEXTE À INSÉRER]",
    checkboxLabel: "Je signe l'Autorisation du Compagnon.",
  },
  politique_confidentialite: {
    type: "politique_confidentialite",
    version: POLITIQUE_CONFIDENTIALITE_VERSION,
    title: "Politique de confidentialité",
    text: "[TEXTE À INSÉRER]",
    checkboxLabel: "J'accepte la politique de confidentialité.",
  },
};

/** Documents présentés à chaque profil, dans l'ordre d'affichage. */
export const ROLE_DOCUMENTS: Record<LegalRole, LegalDocumentType[]> = {
  client: ["cgu_cgv", "mandat_famille", "demarrage_anticipe", "politique_confidentialite"],
  companion: ["cgu_cgv", "autorisation_compagnon", "politique_confidentialite"],
};

/** Seul document facultatif. */
export const OPTIONAL_DOCUMENTS: LegalDocumentType[] = ["demarrage_anticipe"];

export function requiredDocuments(role: LegalRole): LegalDocumentType[] {
  return ROLE_DOCUMENTS[role].filter((t) => !OPTIONAL_DOCUMENTS.includes(t));
}

/** Documents obligatoires dont la version en vigueur n'a pas été signée. */
export function missingSignatures(role: LegalRole, signed: { document_type: string; document_version: string }[]): LegalDocumentType[] {
  return requiredDocuments(role).filter(
    (t) => !signed.some((s) => s.document_type === t && s.document_version === LEGAL_DOCUMENTS[t].version),
  );
}
