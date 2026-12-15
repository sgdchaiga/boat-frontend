import * as pdfjs from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

export type ExtractedPdf = {
  pageCount: number;
  pages: Array<{ page: number; lines: string[] }>;
  text: string;
  tableRows: string[][];
  warnings: string[];
};

type PositionedText = { text: string; x: number; y: number; width: number };

function linesFromItems(items: PositionedText[]): string[] {
  const groups: PositionedText[][] = [];
  [...items].sort((a, b) => b.y - a.y || a.x - b.x).forEach((item) => {
    const line = groups.find((candidate) => Math.abs(candidate[0].y - item.y) < 3);
    if (line) line.push(item); else groups.push([item]);
  });
  return groups.map((line) => {
    const sorted = line.sort((a, b) => a.x - b.x);
    let previousEnd = 0;
    return sorted.map((item, index) => {
      const gap = index ? item.x - previousEnd : 0;
      previousEnd = item.x + Math.max(item.width, item.text.length * 4);
      return `${index && gap > 18 ? "\t" : index && gap > 2 ? " " : ""}${item.text}`;
    }).join("").replace(/\s+\t/g, "\t").trim();
  }).filter(Boolean);
}

export async function extractDigitalPdf(file: File): Promise<ExtractedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data: bytes });
  const document = await task.promise;
  const pages: Array<{ page: number; lines: string[] }> = [];
  const warnings: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const items = content.items.flatMap((item) => {
      if (!("str" in item) || !item.str.trim() || !("transform" in item)) return [];
      const transform = item.transform as number[];
      return [{ text: item.str, x: transform[4] || 0, y: transform[5] || 0, width: "width" in item ? Number(item.width) || 0 : 0 }];
    });
    const lines = linesFromItems(items);
    if (!lines.length) warnings.push(`Page ${pageNumber} has no embedded text. It may be scanned and requires OCR.`);
    pages.push({ page: pageNumber, lines });
  }
  const tableRows = pages.flatMap(({ page, lines }) => lines.filter((line) => /\t|\s{3,}/.test(line)).map((line) => [`Page ${page}`, ...line.split(/\t+|\s{3,}/).map((cell) => cell.trim())]));
  if (!tableRows.length) warnings.push("No clear table boundaries were detected. Review the extracted text before exporting.");
  return { pageCount: document.numPages, pages, text: pages.flatMap((page) => page.lines).join("\n"), tableRows, warnings };
}

/** Renders pages locally for OCR. Source pixels remain in the browser until the caller sends an OCR request. */
export async function renderPdfPagesForOcr(file: File, maxPages = 25): Promise<string[]> {
  const pdfDocument = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const count = Math.min(pdfDocument.numPages, maxPages);
  const images: string[] = [];
  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    const page = await pdfDocument.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare this PDF page for OCR.");
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    images.push(canvas.toDataURL("image/png"));
  }
  if (pdfDocument.numPages > maxPages) throw new Error(`OCR is limited to the first ${maxPages} pages at a time. Split the PDF before retrying.`);
  return images;
}
