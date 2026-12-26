# Notes from running a reference implementation against the sandbox, 11 Dec 2026

Recorded because both cost time to rediscover.

1. The sandbox host. `zatca-xml-js` bundles `https://gw-apic-gov.gazt.gov.sa/e-invoicing/developer-portal`, which no longer resolves. The working base URL for the developer-portal sandbox is `https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal`. Any implementation pinned to the old host fails at DNS before it reaches ZATCA.

2. Success looks like 202, not 200. The reporting endpoint answers a valid simplified invoice with HTTP 202 and a validationResults block carrying warnings only (for the sample invoice: BR-KSA-71 buyer name, invoiceTimeStamp_QRCODE_INVALID). Code that requires exactly 200 reports a failure on a document ZATCA accepted.

3. What an accepted B2C document looks like, for comparison when a submission is rejected: one ds:Signature with Id="signature", two references (URI="" and URI="#xadesSignedProperties" with Type xmldsig#SignatureProperties), ECDSA SignatureValue 96 characters, KeyInfo carrying the X509 certificate, and ds:Object carrying xades:QualifyingProperties Target="signature".

4. The digest rule, confirmed twice: the DigestValue for #xadesSignedProperties equals base64(hex(sha256(C))) where C is a fixed canonical string with four values substituted (SigningTime, certificate digest, issuer name, serial). ZATCA's own SDK sample reproduces this exactly at 1,686 bytes, and so does a document this sandbox accepted on 11 Dec 2026. The shipped element's own bytes are not what is hashed.

5. What the sandbox actually validates. It accepted a simplified invoice signed with the placeholder production certificate it hands out (issuer CN=eInvoicing, a one-component name, chain not the production CA), and it accepted the same document a second time when it was resubmitted. A passing sandbox run therefore proves the document is well-formed and accepted by a lenient gateway; it does not prove ZATCA would accept it in production. Every claim resting on a sandbox result carries that bound.

6. Certificate is not the difference. On 11 Dec 2026 the library's document was resubmitted with the library's own credentials and returned HTTP 202 with reportingStatus REPORTED and no errors. Our invoice body, signed with that same certificate and submitted with that same credentials, returned HTTP 400 signed-properties-hashing in the same minute. Same auth, same certificate, same endpoint: the difference is inside the document, not the key material.

7. Correction, 11 Dec 2026, same day. An earlier revision of my working notes recorded that the invoice body digest was the operative fault, because patching it made the signed-properties-hashing error disappear. That reading was wrong. The gateway checks the QR code against the invoice hash before it checks the XAdES block: with the body digest patched and the QR left alone the two disagreed, so the submission failed that check first and never reached the XAdES check. The error changed because the order of the checks changed, not because anything was fixed.

   The body digest was wrong and is now fixed: computed over the canonical form, byte-identical to an independent canonicaliser on all six document types, with the QR rebuilt from it and verified to decode to it. With that in place the submission still returns signed-properties-hashing. No result from the variant runs before that correction should be read as eliminating anything, because all of them were confounded by the body digest being wrong.

8. Rule for any future mutation: the QR is bound to the certificate. The QR carries the certificate's public key and its CA signature, and the gateway cross-checks all three. Swapping a signature block without rebuilding the QR produces publicKey_QRCODE_INVALID, INVOICE_SIGNATURE_VALUE_QRCODE_INVALID and CERTIFICATE_SIGNATURE_QRCODE_INVALID, and those three say nothing about the field under test. Change one field and carry the QR with it.

9. The bound, 11 Dec 2026. The sandbox reports a document produced by the reference implementation and does not report one produced by this bridge, against the same credentials and the same VAT, in the same minute. Two mutations bracket the difference without naming it:
   - the accepted document with only its SignedProperties element bytes replaced by ours (same values, same digest): 400 signed-properties-hashing. The element's bytes matter to the gateway.
   - our document shipping the accepted document's exact element form: 400 signed-properties-hashing. The form alone does not carry the acceptance.
   So the difference is not one field that can be swapped. It lies in the document as a whole, and it is not yet identified.
   What is proven: the SignedProperties digest rule (reproduced against ZATCA's own SDK sample and against an accepted document), the canonical body digest (byte-identical to an independent canonicaliser on all six document types), the QR carrying that digest, and B2B clearance at HTTP 202 CLEARED throughout. What is not proven: that this bridge's simplified invoices can be reported to the sandbox at all.

10. Recommended next move, with the method. Diff the two full documents, not the signature block: the accepted one and ours, element by element, from the invoice root down. The pairing has an oracle at every step, so the work is comparison rather than guessing, and the two mutation results in section 9 say the answer is in the document as a whole rather than in one field.

    Method:
    a. Take the accepted document as the base and, for each element in ours that is absent or different, apply that single change to the base, rebuild the QR from the same certificate, re-sign the invoice hash with the same key, and submit with the same credentials. One change per submission, and the QR travels with it or the three QR errors make the run unreadable.
    b. Where a change cannot be made without touching the body hash, rebuild the QR and re-sign, and keep a control submission of the untouched base in the same session so a drift in the sandbox is distinguishable from a regression.
    c. Record the first mutation that turns 202 into 400: that element is the cause, and the previous mutation is the shape the signer must produce.
    d. The two known differences to start from: the body carries PaymentMeans in ours and not in theirs, and the InvoiceTypeCode name attribute reads 0200000 in ours against 0211010 in theirs.

    Not this week's work: it does not produce revenue, and the offer page carries the honest bound in the meantime.

11. The cause, found and fixed, 13 Dec 2026. Section 9 left the difference unidentified; it was one character sequence, and it was in our element all along.

**Status on 26 December 2026: the direction changed.** The 13 December result below reproduces on that day's code, but the build now keeps ZATCA's specification form (base64 of the raw SHA-256) and the sandbox rejects it with 400 signed-properties-hashing while accepting the non-specification base64-of-hex form that produced the 200s below; three runs, with request ids and commit ids, are in [evidence/sandbox-run-2026-12-26.md](../evidence/sandbox-run-2026-12-26.md), and this section is the record of what was learned on 13 December rather than today's status.

    The reporting endpoint canonicalizes the SignedProperties element with C14N11 as it appears in the submitted document and hashes that, then compares it with the digest in the ds:Reference. The signer hashed the raw template. The two agreed on every byte except one: C14N writes the empty element as `<ds:DigestMethod ...></ds:DigestMethod>` where our template emitted `<ds:DigestMethod .../>`. Everything else in the element was already canonical, which is why the earlier comparison against ZATCA's reference template matched byte for byte and still failed.

    How it was established, against the sandbox on 13 Dec 2026 with one set of credentials throughout:
    - The bridge's simplified invoice, unchanged: 400 signed-properties-hashing, request db2f40ee-c009-4b86-bc05-40de300dda97.
    - The same document with only the reference digest replaced by sha256(C14N11 of the shipped element), hex then base64: 200 REPORTED, request 4d07aa13-30a7-4370-ab7f-28c27a1cf30e.
    - The same document with the digest computed over the element minus its xmlns:ds declarations: 400 signed-properties-hashing, request 8e375d55-f976-4e0e-8b14-9d00d1c20eb4. That rules out the "hash the namespace-free form" reading.
    - After the one-line template change, a freshly signed simplified invoice: 200 REPORTED, validationResults PASS, no errors and no warnings, request 5a8d5d90-687d-4692-bc99-522c92c351a5.

    This reconciles section 9. Replacing the accepted document's element bytes with ours broke it because ours differed from canonical by that self-closing tag. Shipping their element form in our document did not fix ours because their shipped form is not the string their digest covers: their library hashes a differently indented template and relies on a re-indentation hack, and their certificate in KeyInfo carries line breaks, which the sandbox rejects with invalid-certificate and certificate-hashing. That second reading is inference from their source, not something we measured.

    The bound that remains: this is the sandbox, which accepts a placeholder production certificate it issues for the test VAT, so a 200 here proves the document is well formed and accepted by that gateway. It does not prove ZATCA would accept it in production, and nothing here is a certification claim.
