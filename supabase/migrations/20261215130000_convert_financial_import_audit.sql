-- BOAT Convert Phase 5: reviewed import staging and a durable source-document audit trail.
-- The original file stays with the customer.  Its SHA-256 fingerprint, filename and each
-- extracted source line make an imported financial record traceable without retaining it.

CREATE TABLE IF NOT EXISTS public.convert_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_filename text NOT NULL,
  source_document_sha256 text NOT NULL CHECK (source_document_sha256 ~ '^[a-f0-9]{64}$'),
  source_document_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  extraction_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  target_module text NOT NULL DEFAULT 'cashbook' CHECK (target_module IN ('cashbook')),
  status text NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('awaiting_approval','approved','posted','rejected')),
  prepared_by uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  approved_at timestamptz,
  posted_by uuid REFERENCES public.staff(id) ON DELETE SET NULL,
  posted_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_convert_import_batches_org_status
  ON public.convert_import_batches (organization_id, status, prepared_at DESC);

CREATE TABLE IF NOT EXISTS public.convert_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.convert_import_batches(id) ON DELETE CASCADE,
  source_line text NOT NULL,
  transaction_date date NOT NULL,
  description text NOT NULL,
  reference text,
  cash_in numeric(15,2) NOT NULL DEFAULT 0 CHECK (cash_in >= 0),
  cash_out numeric(15,2) NOT NULL DEFAULT 0 CHECK (cash_out >= 0),
  selected boolean NOT NULL DEFAULT true,
  reviewer_note text,
  posted_cashbook_entry_id uuid REFERENCES public.general_business_cashbook_entries(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((cash_in > 0 AND cash_out = 0) OR (cash_out > 0 AND cash_in = 0))
);

CREATE INDEX IF NOT EXISTS idx_convert_import_rows_batch ON public.convert_import_rows (batch_id);

CREATE TABLE IF NOT EXISTS public.convert_import_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.convert_import_batches(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('prepared','approved','posted','rejected')),
  event_note text,
  actor_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.convert_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convert_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.convert_import_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "convert_import_batches_same_org" ON public.convert_import_batches;
CREATE POLICY "convert_import_batches_same_org" ON public.convert_import_batches FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff s WHERE s.id = auth.uid() AND s.organization_id = organization_id));

DROP POLICY IF EXISTS "convert_import_rows_same_org" ON public.convert_import_rows;
CREATE POLICY "convert_import_rows_same_org" ON public.convert_import_rows FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.convert_import_batches b JOIN public.staff s ON s.organization_id = b.organization_id WHERE b.id = batch_id AND s.id = auth.uid()));

DROP POLICY IF EXISTS "convert_import_events_same_org" ON public.convert_import_events;
CREATE POLICY "convert_import_events_same_org" ON public.convert_import_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.convert_import_batches b JOIN public.staff s ON s.organization_id = b.organization_id WHERE b.id = batch_id AND s.id = auth.uid()));

CREATE OR REPLACE FUNCTION public.create_convert_import_batch(
  p_organization_id uuid,
  p_source_filename text,
  p_source_document_sha256 text,
  p_source_document_metadata jsonb,
  p_extraction_snapshot jsonb,
  p_rows jsonb,
  p_review_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_batch_id uuid := gen_random_uuid(); v_row jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM staff WHERE id = auth.uid() AND organization_id = p_organization_id) THEN
    RAISE EXCEPTION 'Not authorized for this organization';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = p_organization_id AND enable_convert = true) THEN
    RAISE EXCEPTION 'BOAT Convert is not enabled for this organization';
  END IF;
  IF coalesce(trim(p_source_filename), '') = '' OR coalesce(p_source_document_sha256, '') !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'A source filename and SHA-256 fingerprint are required';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 OR jsonb_array_length(p_rows) > 1000 THEN
    RAISE EXCEPTION 'Choose between 1 and 1000 reviewed rows';
  END IF;

  INSERT INTO convert_import_batches(id,organization_id,source_filename,source_document_sha256,source_document_metadata,extraction_snapshot,prepared_by,review_note)
  VALUES(v_batch_id,p_organization_id,trim(p_source_filename),lower(p_source_document_sha256),coalesce(p_source_document_metadata,'{}'::jsonb),coalesce(p_extraction_snapshot,'{}'::jsonb),auth.uid(),nullif(trim(p_review_note),''));

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows)
  LOOP
    IF coalesce(trim(v_row->>'source_line'),'') = '' OR coalesce(trim(v_row->>'description'),'') = ''
      OR coalesce(v_row->>'transaction_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR NOT (((coalesce((v_row->>'cash_in')::numeric,0)) > 0 AND coalesce((v_row->>'cash_out')::numeric,0) = 0)
           OR ((coalesce((v_row->>'cash_out')::numeric,0)) > 0 AND coalesce((v_row->>'cash_in')::numeric,0) = 0)) THEN
      RAISE EXCEPTION 'Each selected row needs a date, description and one positive cash direction';
    END IF;
    INSERT INTO convert_import_rows(batch_id,source_line,transaction_date,description,reference,cash_in,cash_out,selected,reviewer_note)
    VALUES(v_batch_id,trim(v_row->>'source_line'),(v_row->>'transaction_date')::date,trim(v_row->>'description'),nullif(trim(v_row->>'reference'),''),(v_row->>'cash_in')::numeric,(v_row->>'cash_out')::numeric,true,nullif(trim(v_row->>'reviewer_note'),''));
  END LOOP;
  INSERT INTO convert_import_events(batch_id,event_type,event_note,actor_id) VALUES(v_batch_id,'prepared','Reviewed rows submitted for independent approval',auth.uid());
  RETURN v_batch_id;
END $$;

CREATE OR REPLACE FUNCTION public.approve_convert_import_batch(p_organization_id uuid,p_batch_id uuid,p_review_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT gb_cashbook_can_control(p_organization_id) THEN RAISE EXCEPTION 'You do not have permission to approve financial imports'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = p_organization_id AND enable_convert = true) THEN RAISE EXCEPTION 'BOAT Convert is not enabled for this organization'; END IF;
  UPDATE convert_import_batches SET status='approved',approved_by=auth.uid(),approved_at=now(),review_note=coalesce(nullif(trim(p_review_note),''),review_note),updated_at=now()
  WHERE id=p_batch_id AND organization_id=p_organization_id AND status='awaiting_approval' AND prepared_by IS DISTINCT FROM auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Batch is unavailable, already handled, or cannot be self-approved'; END IF;
  INSERT INTO convert_import_events(batch_id,event_type,event_note,actor_id) VALUES(p_batch_id,'approved','Independent approval completed',auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.post_convert_import_batch(
  p_organization_id uuid,p_batch_id uuid,p_cash_gl_account_id uuid,p_counterpart_gl_account_id uuid,p_payment_method text DEFAULT 'bank_transfer'
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_entry_id uuid; v_posted integer := 0;
BEGIN
  IF NOT gb_cashbook_can_control(p_organization_id) THEN RAISE EXCEPTION 'You do not have permission to post financial imports'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = p_organization_id AND enable_convert = true) THEN RAISE EXCEPTION 'BOAT Convert is not enabled for this organization'; END IF;
  IF p_payment_method NOT IN ('cash','mobile_money','bank_transfer','card','wallet') THEN RAISE EXCEPTION 'Choose a valid payment method'; END IF;
  IF p_cash_gl_account_id = p_counterpart_gl_account_id THEN RAISE EXCEPTION 'Cash/bank and counterpart accounts must be different'; END IF;
  IF NOT EXISTS (SELECT 1 FROM convert_import_batches WHERE id=p_batch_id AND organization_id=p_organization_id AND status='approved') THEN RAISE EXCEPTION 'Only independently approved imports can be posted'; END IF;
  FOR r IN SELECT * FROM convert_import_rows WHERE batch_id=p_batch_id AND selected=true AND posted_cashbook_entry_id IS NULL ORDER BY created_at,id
  LOOP
    v_entry_id := post_general_business_cashbook_entry(p_organization_id,r.transaction_date,NULL,p_payment_method,r.description,NULL,NULL,p_counterpart_gl_account_id,p_cash_gl_account_id,r.cash_in,r.cash_out,r.reference);
    UPDATE convert_import_rows SET posted_cashbook_entry_id=v_entry_id WHERE id=r.id;
    v_posted := v_posted + 1;
  END LOOP;
  IF v_posted = 0 THEN RAISE EXCEPTION 'No unposted rows are available'; END IF;
  UPDATE convert_import_batches SET status='posted',posted_by=auth.uid(),posted_at=now(),updated_at=now() WHERE id=p_batch_id;
  INSERT INTO convert_import_events(batch_id,event_type,event_note,actor_id) VALUES(p_batch_id,'posted',v_posted::text||' cashbook row(s) posted to the journal ledger',auth.uid());
  RETURN v_posted;
END $$;

GRANT SELECT ON public.convert_import_batches,public.convert_import_rows,public.convert_import_events TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_convert_import_batch(uuid,text,text,jsonb,jsonb,jsonb,text),public.approve_convert_import_batch(uuid,uuid,text),public.post_convert_import_batch(uuid,uuid,uuid,uuid,text) TO authenticated;
