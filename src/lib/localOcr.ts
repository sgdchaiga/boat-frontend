export type OcrResult = { text: string; confidence: number; pages: number; warning?: string };

export async function recognizeLocalImage(file: File, onProgress?: (value: number) => void): Promise<OcrResult> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) return recognizeLocalPdf(file, onProgress);
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { logger: (item) => onProgress?.(Math.round((item.progress || 0) * 100)) });
  try {
    const result = await worker.recognize(file);
    return { text: result.data.text.trim(), confidence: result.data.confidence, pages: 1 };
  } finally { await worker.terminate(); }
}

/** Runs locally in the browser. A page limit protects the UI; larger documents belong in a background job. */
export async function recognizeLocalPdf(file: File, onProgress?: (value: number) => void): Promise<OcrResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pageCount = Math.min(pdf.numPages, 5); const parts: string[] = []; let confidenceTotal = 0;
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber); const viewport = page.getViewport({ scale: 1.75 });
    const canvas = document.createElement("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, canvasContext: canvas.getContext("2d") as CanvasRenderingContext2D, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("PDF page could not be rendered.")), "image/png"));
    const result = await recognizeLocalImage(new File([blob], `page-${pageNumber}.png`, { type: "image/png" }), (value) => onProgress?.(Math.round((((pageNumber - 1) + value / 100) / pageCount) * 100)));
    parts.push(`--- Page ${pageNumber} ---\n${result.text}`); confidenceTotal += result.confidence;
  }
  return { text: parts.join("\n\n"), confidence: confidenceTotal / pageCount, pages: pageCount, warning: pdf.numPages > pageCount ? `Only the first ${pageCount} pages were processed locally.` : undefined };
}
