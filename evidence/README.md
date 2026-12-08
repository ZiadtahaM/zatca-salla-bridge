# Captured sandbox runs

Each directory here is the output of one run of
`npx tsx tools/cli/capture-sandbox-proof.ts <otp>` against the ZATCA
developer-portal sandbox (`gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal`).

Files per run:

- `evidence.json` - every endpoint called, HTTP status, ZATCA request id, and the
  error codes ZATCA returned. No credentials or tokens are stored.
- `signed-b2b-invoice.xml` - the standard invoice as signed, before submission.
- `cleared-b2b-invoice.xml` - the cleared invoice ZATCA returned, carrying its own
  signature and QR. This is the artifact a client can inspect.
- `invoice-bilingual.pdf` - the PDF/A-3 rendering with the Arabic header and the
  TLV QR drawn as an image.

The run needs no merchant credentials: the developer-portal sandbox accepts the
test VAT 399999999900003 with any six-digit OTP. Production Fatoora does not, and
nothing here proves production onboarding.
