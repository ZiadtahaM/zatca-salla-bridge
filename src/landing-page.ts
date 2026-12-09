// Public landing page for the root route.
// It exists so a visitor arriving from the README sees what the bridge does and
// what the demo needs, instead of being redirected into the portal's JSON 401.
// Every statement here is taken from README.md and VERIFICATION.md.

export const landingPageHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ZATCA Phase 2 E-Invoicing Bridge for Salla</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.55; }
  main { max-width: 46rem; margin: 0 auto; padding: 2.5rem 1.25rem 3rem; }
  h1 { font-size: 1.6rem; margin: 0 0 .5rem; letter-spacing: -.01em; }
  .lede { font-size: 1.02rem; margin: 0 0 1.75rem; color: #444; }
  h2 { font-size: .82rem; text-transform: uppercase; letter-spacing: .08em; color: #666; margin: 2rem 0 .6rem; }
  ul { margin: 0; padding-left: 1.1rem; }
  li { margin: .3rem 0; }
  .note { border-left: 3px solid #c9a227; padding: .1rem 0 .1rem .9rem; margin: .4rem 0 0; }
  .needs { background: #f6f6f6; padding: .9rem 1rem; border-radius: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .92em; }
  a { color: #0b62c4; }
  footer { margin-top: 2.5rem; font-size: .85rem; color: #666; }
  @media (prefers-color-scheme: dark) {
    body { background: #121212; color: #e8e8e8; }
    .lede, h2, footer { color: #a8a8a8; }
    .needs { background: #1d1d1d; }
    a { color: #7db7ff; }
  }
</style>
</head>
<body>
<main>
  <h1>ZATCA Phase 2 E-Invoicing Bridge for Salla</h1>
  <p class="lede">An e-invoicing bridge connecting Saudi e-commerce stores on Salla to ZATCA Phase 2 (Fatoora). It keeps monotonic ICV sequence counters and an unbroken PIH hash chain, signs with single-pass XAdES-BES, encodes the 127-byte BER TLV QR, and retries ZATCA outages with HTTP 303 clearance fallback.</p>

  <h2>What works today, verified on the sandbox</h2>
  <ul>
    <li>CSR onboarding on the ZATCA developer-portal sandbox; the compliance CSID is issued.</li>
    <li>All six compliance documents are accepted.</li>
    <li>A production CSID is issued for the test VAT.</li>
    <li>Standard B2B invoices are cleared (clearance returns 202 / CLEARED).</li>
  </ul>

  <h2>Open item</h2>
  <p class="note">Simplified B2C reporting is not working yet: the reporting endpoint rejects the document with a signed-properties hashing error. Nothing here has been tested against production Fatoora or with a real taxpayer's credentials.</p>

  <h2>What this demo needs</h2>
  <p class="needs">The merchant portal at <code>/portal</code> is gated by merchant authentication: it needs a Salla session or a signed session token, and answers a visitor without one with a JSON 401. There is no public demo login, so this page is what an anonymous visitor can read. The liveness probe at <code>/health</code> answers without authentication.</p>

  <h2>Source and evidence</h2>
  <ul>
    <li><a href="https://github.com/ZiadtahaM/zatca-salla-bridge">github.com/ZiadtahaM/zatca-salla-bridge</a>: code, architecture and the API reference.</li>
    <li><a href="https://github.com/ZiadtahaM/zatca-salla-bridge/blob/master/VERIFICATION.md">VERIFICATION.md</a>: the sandbox checks behind the list above.</li>
  </ul>

  <footer>Salla only. Nothing on this page has been tested in production.</footer>
</main>
</body>
</html>
`;
