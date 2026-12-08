CREATE TABLE public.signature_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('mandat_famille','autorisation_compagnon','contrat_travail')),
  document_version text NOT NULL,
  contract_id uuid,
  document_hash text,
  event text NOT NULL DEFAULT 'signed',
  signed_at timestamptz NOT NULL DEFAULT now(),
  ip_address text
);
CREATE INDEX signature_proofs_user_idx ON public.signature_proofs (user_id, document_type);
CREATE INDEX signature_proofs_contract_idx ON public.signature_proofs (contract_id);
GRANT SELECT ON public.signature_proofs TO authenticated;
GRANT ALL ON public.signature_proofs TO service_role;
ALTER TABLE public.signature_proofs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Mandataire reads signature proofs" ON public.signature_proofs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'mandataire'));
COMMENT ON TABLE public.signature_proofs IS 'Conservation 5 ans à compter de la clôture du compte';