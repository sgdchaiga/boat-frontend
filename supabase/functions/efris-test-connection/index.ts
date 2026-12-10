import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { assessProviderReadiness, type EfrisProviderCode } from "../_shared/efrisProvider.ts";

const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Content-Type": "application/json" };
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), { status: 405, headers });
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !serviceKey) return new Response(JSON.stringify({ ok: false, error: "Server configuration is incomplete" }), { status: 500, headers });
  const client = createClient(url, anon, { global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
  const { data: auth } = await client.auth.getUser();
  if (!auth.user) return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 401, headers });
  const { data: staff } = await client.from("staff").select("organization_id,role").eq("id", auth.user.id).maybeSingle();
  if (!staff?.organization_id || !["admin", "super_admin", "manager"].includes(String(staff.role || "").toLowerCase())) return new Response(JSON.stringify({ ok: false, error: "Only an organization administrator can test EFRIS configuration" }), { status: 403, headers });
  const { data: config, error } = await client.from("efris_configurations").select("provider_code,environment,taxpayer_tin").eq("organization_id", staff.organization_id).maybeSingle();
  if (error || !config) return new Response(JSON.stringify({ ok: false, error: "EFRIS configuration was not found" }), { status: 404, headers });
  const readiness = assessProviderReadiness(config.provider_code as EfrisProviderCode, config.environment as "sandbox" | "production", Boolean(config.taxpayer_tin?.trim()));
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  await service.from("efris_configurations").update({ connection_status: readiness.ready ? "connected" : "unverified", connection_checked_at: new Date().toISOString(), connection_message: readiness.message, updated_by: auth.user.id }).eq("organization_id", staff.organization_id);
  return new Response(JSON.stringify({ ok: readiness.ready, configuration_valid: readiness.code !== "tin_required", submitted: false, ...readiness }), { status: readiness.ready ? 200 : 409, headers });
});
