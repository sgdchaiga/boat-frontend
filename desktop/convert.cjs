const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const SUPPORTED = new Set([".docx", ".doc", ".xlsx", ".xls"]);

function ensureHistoryTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS convert_history (
    id TEXT PRIMARY KEY, original_filename TEXT NOT NULL, source_format TEXT NOT NULL,
    output_format TEXT NOT NULL, created_at TEXT NOT NULL, file_size INTEGER NOT NULL,
    status TEXT NOT NULL, output_filename TEXT, output_path TEXT, warning TEXT, error TEXT
  )`);
}

function libreOfficeCommand() {
  return process.env.BOAT_LIBREOFFICE_PATH || "soffice";
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, ...options });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (v) => (stdout += v.toString()));
    child.stderr.on("data", (v) => (stderr += v.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve({ stdout, stderr }) : reject(new Error((stderr || stdout || `LibreOffice exited with code ${code}.`).trim()))));
  });
}

async function diagnostics() {
  try {
    const result = await run(libreOfficeCommand(), ["--version"]);
    return { available: true, detail: (result.stdout || result.stderr).trim() || "LibreOffice is available." };
  } catch (_error) {
    return { available: false, detail: "LibreOffice was not found. Install LibreOffice or set BOAT_LIBREOFFICE_PATH to soffice.exe." };
  }
}

function history(db, limit = 50) {
  ensureHistoryTable(db);
  return db.prepare("SELECT * FROM convert_history ORDER BY created_at DESC LIMIT ?").all(Math.max(1, Math.min(Number(limit) || 50, 200)));
}

function pruneHistory(db, olderThanDays) {
  ensureHistoryTable(db);
  const days = Number(olderThanDays);
  if (!Number.isFinite(days) || days < 1 || days > 3650) throw new Error("Retention must be between 1 and 3650 days.");
  const cutoff = new Date(Date.now() - Math.floor(days) * 86400000).toISOString();
  const result = db.prepare("DELETE FROM convert_history WHERE created_at < ?").run(cutoff);
  return { ok: true, deleted: result.changes };
}

function clearHistory(db) {
  ensureHistoryTable(db);
  const result = db.prepare("DELETE FROM convert_history").run();
  return { ok: true, deleted: result.changes };
}

async function convertToPdf(db, sourcePath, outputDirectory) {
  ensureHistoryTable(db);
  const extension = path.extname(sourcePath).toLowerCase();
  if (!SUPPORTED.has(extension)) throw new Error("Choose a supported Word or Excel file (.doc, .docx, .xls, or .xlsx).");
  const stat = fs.statSync(sourcePath);
  if (!stat.isFile() || stat.size > 100 * 1024 * 1024) throw new Error("The selected file is unavailable or exceeds the 100 MB local conversion limit.");
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const outputDir = outputDirectory && fs.existsSync(outputDirectory) ? outputDirectory : path.dirname(sourcePath);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "boat-convert-"));
  const expectedName = `${path.basename(sourcePath, extension)}.pdf`;
  const tempOutput = path.join(tempDir, expectedName);
  try {
    await run(libreOfficeCommand(), ["--headless", "--convert-to", "pdf", "--outdir", tempDir, sourcePath]);
    if (!fs.existsSync(tempOutput) || fs.statSync(tempOutput).size < 100) throw new Error("LibreOffice did not create a complete PDF output.");
    let outputPath = path.join(outputDir, expectedName);
    if (path.resolve(outputPath) === path.resolve(sourcePath)) throw new Error("The output path would overwrite the source document.");
    if (fs.existsSync(outputPath)) outputPath = path.join(outputDir, `${path.basename(sourcePath, extension)}-converted-${Date.now()}.pdf`);
    fs.copyFileSync(tempOutput, outputPath, fs.constants.COPYFILE_EXCL);
    const row = { id, original_filename: path.basename(sourcePath), source_format: extension.slice(1), output_format: "pdf", created_at: createdAt, file_size: stat.size, status: "successful", output_filename: path.basename(outputPath), output_path: outputPath, warning: null, error: null };
    db.prepare(`INSERT INTO convert_history (id,original_filename,source_format,output_format,created_at,file_size,status,output_filename,output_path,warning,error) VALUES (@id,@original_filename,@source_format,@output_format,@created_at,@file_size,@status,@output_filename,@output_path,@warning,@error)`).run(row);
    return { ok: true, status: "successful", outputPath, outputFilename: row.output_filename, warning: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Conversion failed.";
    db.prepare(`INSERT INTO convert_history (id,original_filename,source_format,output_format,created_at,file_size,status,output_filename,output_path,warning,error) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, path.basename(sourcePath), extension.slice(1), "pdf", createdAt, stat.size, "failed", null, null, null, message);
    return { ok: false, status: "failed", outputPath: null, outputFilename: null, warning: null, error: message };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}

module.exports = { diagnostics, ensureHistoryTable, history, pruneHistory, clearHistory, convertToPdf };
