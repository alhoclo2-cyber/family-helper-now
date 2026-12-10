import { test as it } from "node:test";
import assert from "node:assert/strict";
const describe = (_n: string, f: () => void) => f();
const expect = (a: unknown) => ({ toEqual: (b: unknown) => assert.deepEqual(a, b) });
import { LEGAL_DOCUMENTS, missingSignatures } from "./legalDocuments";

const v = (t: keyof typeof LEGAL_DOCUMENTS) => ({ document_type: t, document_version: LEGAL_DOCUMENTS[t].version });

describe("signatures à l'inscription", () => {
  it("Famille : démarrage anticipé facultatif, le reste obligatoire", () => {
    expect(missingSignatures("client", [v("cgu_cgv"), v("mandat_famille"), v("politique_confidentialite")])).toEqual([]);
    expect(missingSignatures("client", [v("cgu_cgv")])).toEqual(["mandat_famille", "politique_confidentialite"]);
  });
  it("Compagnon : CGU-CGV, Autorisation et confidentialité obligatoires", () => {
    expect(missingSignatures("companion", [])).toEqual(["cgu_cgv", "autorisation_compagnon", "politique_confidentialite"]);
  });
  it("une ancienne version ne compte pas", () => {
    expect(missingSignatures("companion", [{ document_type: "cgu_cgv", document_version: "ancienne" }, v("autorisation_compagnon"), v("politique_confidentialite")])).toEqual(["cgu_cgv"]);
  });
});
