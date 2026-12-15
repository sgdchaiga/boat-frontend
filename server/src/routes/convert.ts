import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { FastifyPluginAsync } from "fastify";

type ConvertBody = { organization_id?: string; file_name?: string; data_url?: string };
const allowed = new Map([[".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], [".doc", "application/msword"], [".xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], [".xls", "application/vnd.ms-excel"]]);

function dataUrl(value: string): { mime: string; bytes: Buffer } | null {
  const match = value.match(/^data:([a-zA-Z0-9.+/-]+);base64,([a-zA-Z0-9+/=\r\n]+)$/);
  if (!match) return null;
  return { mime: match[1].toLowerCase(), bytes: Buffer.from(match[2].replace(/\s/g, ""), "base64") };
}

function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let output = "";
    child.stderr.on("data", (v) => (output += String(v)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(output.trim() || `LibreOffice exited with ${code}.`))));
  });
}

async function authorize(req: { headers: { authorization?: string } }, organizationId: string) {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "").trim();
  if (!url || !key) throw new Error("Online conversion is not configured on this BOAT server.");
  if (!token) throw new Error("Sign in is required to use online conversion.");
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) throw new Error("Your sign-in session could not be verified.");
  const [{ data: organization }, { data: member }, { data: platformAdmin }] = await Promise.all([
    admin.from("organizations").select("enable_convert").eq("id", organizationId).maybeSingle(),
    admin.from("organization_members").select("user_id").eq("organization_id", organizationId).eq("user_id", auth.user.id).eq("is_active", true).maybeSingle(),
    admin.from("platform_admins").select("user_id").eq("user_id", auth.user.id).maybeSingle(),
  ]);
  if (!organization?.enable_convert) throw new Error("BOAT Convert is not enabled for this organization.");
  if (!member && !platformAdmin) throw new Error("You do not have access to this organization.");
}

export const convertRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: ConvertBody }>("/convert/to-pdf", { bodyLimit: 30 * 1024 * 1024 }, async (req, reply) => {
    const organizationId = String(req.body?.organization_id || "");
    const fileName = path.basename(String(req.body?.file_name || "document"));
    const extension = path.extname(fileName).toLowerCase();
    const source = dataUrl(String(req.body?.data_url || ""));
    if (!organizationId || !allowed.has(extension) || !source || source.mime !== allowed.get(extension)) return reply.code(400).send({ ok: false, message: "Choose a supported Word or Excel document under 20 MB." });
    if (!source.bytes.length || source.bytes.length > 20 * 1024 * 1024) return reply.code(413).send({ ok: false, message: "Online conversion accepts files up to 20 MB." });
    try { await authorize(req, organizationId); } catch (error) { return reply.code(403).send({ ok: false, message: error instanceof Error ? error.message : "Not authorized." }); }
    const workDir = await mkdtemp(path.join(tmpdir(), "boat-online-convert-"));
    const sourcePath = path.join(workDir, `${randomUUID()}${extension}`);
    const outputPath = path.join(workDir, `${path.basename(sourcePath, extension)}.pdf`);
    try {
      await writeFile(sourcePath, source.bytes);
      await run(process.env.BOAT_LIBREOFFICE_PATH?.trim() || "soffice", ["--headless", "--convert-to", "pdf", "--outdir", workDir, sourcePath]);
      const pdf = await readFile(outputPath);
      if (pdf.length < 100) throw new Error("The conversion produced an incomplete PDF.");
      return reply.send({ ok: true, output_filename: `${path.basename(fileName, extension)}.pdf`, output_base64: pdf.toString("base64") });
    } catch (error) {
      req.log.warn({ error }, "Online document conversion failed");
      return reply.code(502).send({ ok: false, message: error instanceof Error ? error.message : "Online conversion failed." });
    } finally { await rm(workDir, { recursive: true, force: true }); }
  });
};
