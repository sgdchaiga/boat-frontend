# BOAT Convert — Phase 1

BOAT Convert runs entirely on the BOAT Desktop computer. It currently converts Word (`.docx`, `.doc`) and Excel (`.xlsx`, `.xls`) documents to PDF through LibreOffice headless mode.

## Setup

Install LibreOffice on each BOAT Desktop workstation. The application looks for `soffice` on the system path. If it is installed elsewhere, start BOAT with `BOAT_LIBREOFFICE_PATH` set to the full path of `soffice.exe`.

For online BOAT, apply the `20261215110000_organizations_enable_convert.sql` database migration, install LibreOffice on the BOAT server, and set `SUPABASE_URL` plus `SUPABASE_SERVICE_ROLE_KEY` in the server environment. A Platform Super Admin then opens **Platform → Organizations**, edits the organization, and enables **BOAT Convert**. The entitlement is off by default.

Use **BOAT Convert** from the Import section. Choose one or more source documents, optionally choose an output folder, and select **Convert to PDF**. Without an output folder, BOAT saves the PDF beside its source file; it never overwrites the original. Name conflicts get a `-converted-<timestamp>` suffix.

## Data protection and status

Source documents remain local. Temporary files are created in the operating system temporary directory and removed after completion. The local SQLite history retains document metadata and outcome only: filename, file size, formats, time, output location and errors. It does not retain document contents or make another copy of source files.

In the online app, each conversion is authorized with the signed-in user's session and organization membership; the server also checks the organization entitlement. The online source and temporary PDF are removed after the response is produced. Downloads go directly to the user's browser. Online history is not yet retained.

LibreOffice availability is checked in the page. If it is unavailable, BOAT does not silently fall back to a lower-fidelity converter.

## Current scope

Phase 1 provides batch Excel-to-PDF and Word-to-PDF conversion plus local history.

Phase 2 adds PDF-to-Excel and PDF-to-Word for digitally generated PDFs. BOAT extracts embedded text locally in the browser, shows the source and editable extraction side by side, identifies likely table rows, and exports a real `.xlsx` workbook or editable `.docx` reconstruction. The Excel workbook includes extracted text, detected tables and review notes. A page with no embedded text is explicitly flagged as requiring OCR; BOAT does not fabricate table cells, figures, descriptions or references.

## OCR and financial review (Phase 3)

For scanned PDFs, choose **Run OCR** after selecting the PDF. Desktop uses the local Windows OCR engine; online BOAT uses the configured BOAT OCR server. OCR is intentionally an explicit action because scanning quality affects accuracy. The current batch limit is 25 pages and the PDF limit is 30 MB.

BOAT recognizes likely transaction rows from dates and amounts, highlights uncertain rows, and includes a financial-review and reconciliation worksheet in the Excel export. It uses detected debit/credit movements and balances only as validation controls; it leaves unclear directions or descriptions for the user to review.

PDF merge/split/rotate and retained online history remain later phases.

## Productivity tools (Phase 4)

BOAT Convert can merge multiple PDFs, extract a range of pages, split selected pages into separate PDFs, and rotate selected pages. These tools use local browser processing for both BOAT Desktop and online users; no PDF is uploaded for these operations.

Desktop conversion history has configurable metadata-retention controls (default choice: 90 days) and a clear-history action. These actions remove only history records—they never remove originals or converted output files.

## Controlled financial import (Phase 5)

After extracting a PDF, select **Prepare rows for financial import**. BOAT copies only the reviewed transaction values into an import draft; it does not post anything at this point. The preparer must review every selected date, description, direction and amount, then submit the batch for approval.

Apply `20261215130000_convert_financial_import_audit.sql` before using this workflow. An authorized cashbook controller who did not prepare the batch independently approves it. Only then can an authorized controller choose the cash/bank and counterpart GL accounts and post the batch to the Cashbook. Each posted cashbook row creates its normal journal-ledger entry and remains subject to the existing cashbook maker/checker controls.

The audit trail records the original filename, a SHA-256 fingerprint calculated in the browser, non-sensitive file metadata, the extracted source line for every imported transaction, review notes, and preparation/approval/posting events. The original document is never uploaded or retained by the import workflow, so retain it under the organization's normal document-retention policy when an auditor may need to verify the fingerprint.
