# Notes from running a reference implementation against the sandbox, 11 Dec 2026

Recorded because both cost time to rediscover.

1. The sandbox host. `zatca-xml-js` bundles `https://gw-apic-gov.gazt.gov.sa/e-invoicing/developer-portal`, which no longer resolves. The working base URL for the developer-portal sandbox is `https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal`. Any implementation pinned to the old host fails at DNS before it reaches ZATCA.

2. Success looks like 202, not 200. The reporting endpoint answers a valid simplified invoice with HTTP 202 and a validationResults block carrying warnings only (for the sample invoice: BR-KSA-71 buyer name, invoiceTimeStamp_QRCODE_INVALID). Code that requires exactly 200 reports a failure on a document ZATCA accepted.

3. What an accepted B2C document looks like, for comparison when a submission is rejected: one ds:Signature with Id="signature", two references (URI="" and URI="#xadesSignedProperties" with Type xmldsig#SignatureProperties), ECDSA SignatureValue 96 characters, KeyInfo carrying the X509 certificate, and ds:Object carrying xades:QualifyingProperties Target="signature".

4. The digest rule, confirmed twice: the DigestValue for #xadesSignedProperties equals base64(hex(sha256(C))) where C is a fixed canonical string with four values substituted (SigningTime, certificate digest, issuer name, serial). ZATCA's own SDK sample reproduces this exactly at 1,686 bytes, and so does a document this sandbox accepted on 11 Dec 2026. The shipped element's own bytes are not what is hashed.

5. What the sandbox actually validates. It accepted a simplified invoice signed with the placeholder production certificate it hands out (issuer CN=eInvoicing, a one-component name, chain not the production CA), and it accepted the same document a second time when it was resubmitted. A passing sandbox run therefore proves the document is well-formed and accepted by a lenient gateway; it does not prove ZATCA would accept it in production. Every claim resting on a sandbox result carries that bound.

6. Certificate is not the difference. On 11 Dec 2026 the library's document was resubmitted with the library's own credentials and returned HTTP 202 with reportingStatus REPORTED and no errors. Our invoice body, signed with that same certificate and submitted with that same credentials, returned HTTP 400 signed-properties-hashing in the same minute. Same auth, same certificate, same endpoint: the difference is inside the document, not the key material.
