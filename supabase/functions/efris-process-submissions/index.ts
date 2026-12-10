import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { assessProviderReadiness, type EfrisProviderCode } from "../_shared/efrisProvider.ts";

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Content-Type": "application/json" };
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") !== secret) return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 401, headers });
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return new Response(JSON.stringify({ ok: false, error: "Missing Supabase environment" }), { status: 500, headers });
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: jobs, error } = await db.rpc("claim_efris_submission_jobs", { p_limit: 20, p_worker_id: "efris-process-submissions" });
  if (error) return new Response(JSON.stringify({ ok: false, error: error.message }), { status: 500, headers });
  const outcomes: unknown[] = [];
  for (const job of jobs || []) {
    const { data: config } = await db.from("efris_configurations").select("provider_code,environment,taxpayer_tin").eq("organization_id", job.organization_id).maybeSingle();
    const readiness = config ? assessProviderReadiness(config.provider_code as EfrisProviderCode, config.environment as "sandbox" | "production", Boolean(config.taxpayer_tin?.trim())) : { code: "configuration_missing", message: "EFRIS configuration is missing." };
    const { error: recorded } = await db.rpc("record_efris_submission_result", { p_queue_id: job.queue_id, p_outcome: "retryable_error", p_error_code: readiness.code, p_error_description: readiness.message, p_retry_after_seconds: 3600 });
    outcomes.push({ queue_id: job.queue_id, code: readiness.code, error: recorded?.message ?? null });
  }
  return new Response(JSON.stringify({ ok: true, processed: outcomes.length, outcomes }), { headers });
});
