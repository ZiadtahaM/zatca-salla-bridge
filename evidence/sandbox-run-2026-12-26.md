# 26 December 2026: the specification digest, and what the sandbox does with it

Three runs of `tools/cli/capture-sandbox-proof.ts` against the ZATCA developer-portal
sandbox (`https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal`), all on
26 December 2026, test VAT 399999999900003, no merchant credentials. The question was
whether the current build still reports a simplified B2C invoice.

| Run | Code | B2B clearance | B2C reporting | ZATCA request id |
| --- | --- | --- | --- | --- |
| `sandbox-run-2026-12-26-head.json` | `master` at 9e5a27d (21 Dec) | 202 CLEARED | 400 NOT_REPORTED, `signed-properties-hashing` | 9e6ff778-d6ef-40a6-b0cf-3025fe832d91 |
| `sandbox-run-2026-12-26-head-minus-9e5a27d.json` | 9e5a27d reverted | 202 CLEARED | 200 REPORTED, no errors | 83c0de9b-f491-400c-9a86-4ec1c7a6b988 |
| `sandbox-run-2026-12-26-ac3411d.json` | the 13 December commit | 202 CLEARED | 200 REPORTED, no errors | d735245f-8b5c-46de-9eed-9ebaa933a53c |

Clearance request ids for the same three runs, in order: f70d59e0-4e7c-4516-bc73-355f1d26d4b5,
4f42a5f4-1807-4525-8933-0f205244b0f5, 1c3ef437-ffc9-43d5-910e-c6ad5443823e. Every status,
request id and error is in the matching JSON file beside this note.

## What the three runs say

The only difference between the first run and the other two is one line in
`src/crypto/zatca-signer.ts`, commit 9e5a27d: the `SignedProperties` `DigestValue`
became the base64 of the raw 32-byte SHA-256 (44 characters) instead of the base64
of the 64-character hex string (88 characters). ZATCA's specification asks for the
44-character form. The developer-portal gateway rejects the 44-character form with
`signed-properties-hashing` and accepts the 88-character one.

So the 13 December result was real, and it was produced by the non-specification
digest. It no longer describes the current build, which keeps the specification
form.

B2B clearance passes in all three runs, with the same validation warning and the
same cleared invoice size, so the difference is confined to the simplified report.

## The status this leaves

- Proven on the sandbox: onboarding, the six compliance documents, the production
  CSID, and standard B2B clearance at 202 CLEARED.
- Implemented to the specification and not accepted by the sandbox: simplified B2C
  reporting.
- Open: the B2C path, until it can be run against production Fatoora with a real
  taxpayer's credentials. Production is the gateway that decides, and the sandbox
  has been shown to disagree with the specification here, so neither result settles
  production.

## Reproducing

    npm install
    npx tsx tools/cli/capture-sandbox-proof.ts 000000

`sandbox-run-2026-12-26-head.json` is that command on `master`. For `sandbox-run-2026-12-26-head-minus-9e5a27d.json`:

    git revert --no-commit 9e5a27d
    npx tsx tools/cli/capture-sandbox-proof.ts 000000

For `sandbox-run-2026-12-26-ac3411d.json`, check out that commit first. Each run writes its own
`evidence/sandbox-run-<date>/` directory; `ZATCA_EVIDENCE_DIR` overrides the path.
