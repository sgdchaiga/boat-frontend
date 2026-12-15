import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";

export async function exportEditableReportDocx(input: { filename: string; title: string; company?: string; period?: string; sourceLabel: string; sections: Array<{ title: string; content: string }> }) {
  const children: Paragraph[] = [];
  if (input.company?.trim()) children.push(new Paragraph({ text: input.company.trim(), heading: HeadingLevel.HEADING_2 }));
  children.push(new Paragraph({ text: input.title || "BOAT Report", heading: HeadingLevel.TITLE }));
  if (input.period?.trim()) children.push(new Paragraph({ children: [new TextRun({ text: `Reporting period: ${input.period.trim()}`, italics: true })] }));
  children.push(new Paragraph({ children: [new TextRun({ text: `Source: ${input.sourceLabel}`, italics: true })] }));
  input.sections.forEach((section) => { children.push(new Paragraph({ text: section.title, heading: HeadingLevel.HEADING_1 })); children.push(new Paragraph(section.content || "No content entered.")); });
  children.push(new Paragraph({ children: [new TextRun({ text: "Professional review is required before final issue.", italics: true })] }));
  const blob = await Packer.toBlob(new Document({ sections: [{ children }] }));
  const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = input.filename.endsWith(".docx") ? input.filename : `${input.filename}.docx`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
}
