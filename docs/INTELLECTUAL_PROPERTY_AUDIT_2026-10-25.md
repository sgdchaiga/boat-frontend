# BOAT intellectual-property audit

**Audit date:** 25 October 2026  
**Scope:** The BOAT source tree at `C:\Projects\BOAT`, including tracked source,
public assets, product documentation, first-party dependency manifests and Git
history. This is a technical IP audit, not legal advice or a trademark-clearance
opinion.

## Executive result

BOAT is strongly identifiable as a proprietary product, but the repository does
not yet contain the basic legal controls needed to prove and communicate that
position on release. The principal risks are missing ownership records and
missing licence/attribution materials, rather than an identified GPL/AGPL
conflict in the direct production dependencies.

Do not represent the product as exclusively owned or trademark-cleared until
the evidence requested below has been collected and counsel has completed the
appropriate registrations/searches.

## Evidence reviewed

- Git remote: `https://github.com/sgdchaiga/boat-frontend.git`.
- Git history begins on 9 April 2026. `git shortlog --all` attributes 444 commits
  to Chaiga George (`gchaiga@gmail.com`) and one commit to `sgdchaiga` at the
  same email address.
- The application identifies itself as **BOAT — Business operations automation
  technologies** in `index.html`; the desktop product name is **BOAT Desktop**;
  the member application is **BOAT SACCO Member App**.
- First-party public branding assets are in `public/`, including
  `boat-logo-square.svg`, `boat-og.svg`, PNG icons and `Boat Logo.png`.
- Root and server `package.json`/lockfiles, source and public assets were
  reviewed. No root `LICENSE`, `NOTICE`, `COPYING`, `AUTHORS`, third-party
  notices, terms of use, privacy policy, or copyright notice was found.
- The actual `.env`, real Supabase secrets file, generated private signing key,
  and public key are ignored by `.gitignore`; the repository contains examples
  only. No tracked live key was identified by this review.

## Findings

| Priority | Finding | Evidence and risk | Required disposition |
| --- | --- | --- | --- |
| P0 | No chain-of-title record | Git authorship is not an IP assignment. The repository cannot establish whether the named contributor, employer, contractors, designers or AI-assisted contributors assigned all rights to the intended BOAT owner. | Execute IP-assignment/confidentiality agreements; retain employment/contractor schedules and a contribution register. Obtain a written confirmation for the initial codebase and all non-code materials. |
| P0 | No proprietary licence or copyright statement | There is no root legal notice and no in-product legal text. Customers and recipients are not told what they may do with the software; the intended owner is not identified. | Have counsel approve a proprietary EULA/SaaS terms and a copyright notice naming the legal owner. Add them to releases and the application’s legal/about surface. Do **not** add a generic open-source `LICENSE` if BOAT is meant to be closed source. |
| P1 | Third-party compliance materials missing | Direct dependencies include MIT, ISC, BSD-2-Clause and Apache-2.0 components. No shipped attribution or licence-text bundle was found. Several permissive licences require preservation of copyright/licence notices; Apache-2.0 also has notice obligations where upstream NOTICE files apply. | Generate and ship a version-pinned `THIRD_PARTY_NOTICES` file with the full applicable licence texts and upstream notices. Include all runtime/transitive packages and desktop runtime components, then repeat for each release. |
| P1 | Brand ownership and clearance unproven | BOAT names and logos are used throughout the web, PWA and desktop products, but no trademark-search result, registration, or logo provenance was found. A code repository cannot establish either. | Confirm the legal owner; run jurisdiction- and class-appropriate clearance searches; preserve logo design source/commission agreement; file word/figurative marks where counsel recommends. |
| P1 | Asset provenance incomplete | The logo SVGs appear first-party/source-authored and no public asset files contain a source attribution. However, `public/Boat Logo.png` is a large raster asset whose creation licence is not documented. Customer logo URLs and uploaded source documents are supported by the product, so their ownership is necessarily external. | Create an asset register with source, creator, date, permission/commission, licence and release use. Contractually require customers to warrant rights to uploaded logos/documents and add takedown handling. |
| P2 | Documentation and training content lack ownership controls | SOPs, guides and generated PDFs are substantial business content with no copyright/usage marking. | Add a footer identifying owner, year, confidential/proprietary status where appropriate, permitted audience and version. Track sources for regulatory/tax references separately. |
| P2 | AI/third-party contribution governance is absent | The repository has no documented policy or contributor certification covering copied code, generated code, prompts, training content or external reference material. | Add a contribution policy requiring provenance declaration, human review and licence checks before merge. Retain prompts/outputs only where they materially support provenance. |

## Direct dependency review

The direct production dependencies inspected were permissively licensed at the
installed versions: MIT (`@fastify/cors`, `@supabase/supabase-js`,
`better-sqlite3`, `fastify`, `fastify-plugin`, `jspdf`, `jspdf-autotable`,
`pg`, `react`, `react-dom`, `react-hot-toast`, `recharts`); ISC
(`lucide-react`, `qrcode.react`); BSD-2-Clause (`dotenv`); and Apache-2.0
(`@prisma/client`, `pdfjs-dist`, `sharp`, `tesseract.js`, `@e965/xlsx`).

No direct GPL, AGPL or LGPL dependency was identified. This is **not** a full
software-bill-of-materials determination: transitive packages, Electron,
native binaries (including `sharp`/libvips), OCR language data and all shipped
release artifacts still need a lockfile-based scan before distribution.

Particular follow-up items:

- `pdfjs-dist` and Tesseract are Apache-2.0; check their distributed notices
  when bundling their code/models.
- The server contains `eng.traineddata`. Record its exact source, version and
  licence as OCR data may have a separate provenance path.
- The Electron desktop package should be included in the release-level notice
  inventory even though it is currently a development dependency.
- Google Identity and Google Sheets are loaded/called as external services;
  their service terms, OAuth-consent text and Google branding requirements
  should be reviewed separately from open-source licensing.

## Trade-secret handling

The ignore rules are a positive control: `.env`, `*.local`,
`supabase/secrets.local.env`, and generated subscription signing keys are
excluded. Preserve that control by using a secret manager for production,
rotating any key ever placed in a worktree or support bundle, and ensuring
release archives exclude local databases, backups, `.tmp` directories and
customer data.

## Release gate

Before the next external/customer release, complete the following in order:

1. Name the legal BOAT owner and collect signed IP assignments from every
   employee, contractor, designer and prior contributor.
2. Obtain counsel-approved proprietary terms/EULA, privacy documentation and
   an in-product copyright notice.
3. Produce a complete, version-locked SBOM and `THIRD_PARTY_NOTICES` bundle
   from both lockfiles and the actual Electron/release build.
4. Establish the asset register; obtain written rights for `Boat Logo.png`,
   each logo variant, OCR data and every included template/document.
5. Complete trademark clearance for BOAT, BOAT Desktop and BOAT SACCO Member
   App in target markets before marketing or registration claims.
6. Add a release review that verifies notices, licence obligations, secrets
   exclusion, customer-content terms and provenance for every newly introduced
   asset or dependency.

## Limitations

This review does not verify off-repository contracts, source artwork files,
third-party cloud/service agreements, trademark registries, customer-uploaded
content, patents, or the licence status of every transitive package/binary.
Those matters require records outside this repository and, where appropriate,
qualified legal advice.
