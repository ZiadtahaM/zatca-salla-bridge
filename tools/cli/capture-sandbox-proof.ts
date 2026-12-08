import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { X509Certificate } from 'node:crypto';
import { generateZatcaCsr, getZatcaBaseUrl, ZatcaEnvironment } from '../../src/services/csr-generator.js';
import { generateComplianceDocumentSet } from '../../src/services/invoice-generator.js';
import { generateZatcaPdfA3Buffer } from '../../src/services/pdf-generator.js';

// Evidence lands in the repository so the run can be inspected later. The
// original probe wrote to .scratch/, which is gitignored, so the 5 December
// sandbox run left nothing behind that anyone could check.
const OUT = process.env.ZATCA_EVIDENCE_DIR || join(process.cwd(), 'evidence', `sandbox-run-${new Date().toISOString().slice(0, 10)}`);

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const t = Date.now();
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await r.text();
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  return { status: r.status, ms: Date.now() - t, requestId: r.headers.get('x-request-id') || 'N/A', body: parsed };
}

function certPemFromToken(token: string) {
  const b64 = Buffer.from(token, 'base64').toString('utf8').replace(/\s+/g, '');
  return `-----BEGIN CERTIFICATE-----\n${(b64.match(/.{1,64}/g) || []).join('\n')}\n-----END CERTIFICATE-----\n`;
}

function extractQrFromXml(xml: string): string {
  const m = xml.match(/<cbc:ID>QR<\/cbc:ID>[\s\S]*?<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)<\/cbc:EmbeddedDocumentBinaryObject>/);
  return m ? m[1] : '';
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const otp = process.argv[2] || process.env.ZATCA_PORTAL_OTP || '000000';
  const environment = (process.env.ZATCA_ENV as ZatcaEnvironment) || 'sandbox';
  const baseUrl = getZatcaBaseUrl(environment);
  const vatNumber = process.env.ZATCA_TEST_VAT || '399999999900003';
  const storeName = process.env.ZATCA_TEST_STORE || 'متجر الاختبار المعتمد للتقنية';
  const crn = process.env.ZATCA_TEST_CRN || '1010010000';

  const evidence: any = { executedAt: new Date().toISOString(), environment, gatewayBaseUrl: baseUrl, vatNumber, steps: {} };
  const workDir = mkdtempSync(join(tmpdir(), 'zatca-capture-'));

  const csr = generateZatcaCsr(workDir, {
    commonName: `TST-${Date.now()}-${vatNumber}`,
    organizationName: storeName,
    organizationUnit: 'Riyadh Branch',
    vatNumber,
    egsSerial: `SRN-${Date.now()}`,
    egsModel: 'SallaBridge-V1',
    egsManufacturer: 'ZatcaSallaBridge',
    registeredAddress: 'King Fahd Road, Riyadh, SA',
    businessCategory: 'Retail',
    environment,
    isProduction: false,
    invoiceType: '1100'
  });

  const ccsid = await post(`${baseUrl}/compliance`, {
    'Accept-Version': 'V2', 'Accept-Language': 'en', 'Content-Type': 'application/json', 'OTP': otp
  }, { csr: csr.csrBase64 });

  evidence.steps.complianceCsid = { httpStatus: ccsid.status, requestId: ccsid.requestId, keys: Object.keys(ccsid.body) };
  if (ccsid.status !== 200 && ccsid.status !== 201) {
    writeFileSync(join(OUT, 'evidence.json'), JSON.stringify(evidence, null, 2));
    console.log('compliance CSID refused', ccsid.status, JSON.stringify(ccsid.body).slice(0, 300));
    return;
  }

  const compToken = ccsid.body.binarySecurityToken;
  const compSecret = ccsid.body.secret;
  const compReqId = String(ccsid.body.requestID || ccsid.body.requestId || '');
  const compCert = certPemFromToken(compToken);
  const x509 = new X509Certificate(compCert);
  evidence.steps.complianceCsid.subject = x509.subject.replace(/\n/g, ', ');
  evidence.steps.complianceCsid.validTo = x509.validTo;

  const compDocs = generateComplianceDocumentSet({ sellerNameArabic: storeName, sellerVat: vatNumber, sellerCrn: crn, privateKeyPem: csr.privateKeyPem, certPem: compCert });
  const compAuth = Buffer.from(`${compToken}:${compSecret}`).toString('base64');
  evidence.steps.complianceInvoices = [];
  for (const doc of compDocs) {
    const r = await post(`${baseUrl}/compliance/invoices`, {
      'Accept-Version': 'V2', 'Accept-Language': 'en', 'Content-Type': 'application/json', 'Authorization': `Basic ${compAuth}`
    }, doc.payload);
    evidence.steps.complianceInvoices.push({ doc: doc.name, typeCode: doc.typeCode, httpStatus: r.status, requestId: r.requestId, status: r.body?.validationResults?.status });
  }

  const pcsid = await post(`${baseUrl}/production/csids`, {
    'Accept-Version': 'V2', 'Accept-Language': 'en', 'Content-Type': 'application/json', 'Authorization': `Basic ${compAuth}`
  }, { compliance_request_id: compReqId });
  evidence.steps.productionCsid = { httpStatus: pcsid.status, requestId: pcsid.requestId, keys: Object.keys(pcsid.body) };
  const prodToken = pcsid.status === 200 || pcsid.status === 201 ? pcsid.body.binarySecurityToken : compToken;
  const prodSecret = pcsid.status === 200 || pcsid.status === 201 ? pcsid.body.secret : compSecret;
  const prodCert = certPemFromToken(prodToken);
  evidence.steps.productionCsid.subject = new X509Certificate(prodCert).subject.replace(/\n/g, ',');

  const prodDocs = generateComplianceDocumentSet({ sellerNameArabic: storeName, sellerVat: vatNumber, sellerCrn: crn, privateKeyPem: csr.privateKeyPem, certPem: prodCert });
  const prodAuth = Buffer.from(`${prodToken}:${prodSecret}`).toString('base64');
  const b2b = prodDocs[0];
  const b2c = prodDocs[3];

  writeFileSync(join(OUT, 'signed-b2b-invoice.xml'), b2b.signedXml, 'utf8');

  const clearance = await post(`${baseUrl}/invoices/clearance/single`, {
    'Accept-Version': 'V2', 'Accept-Language': 'en', 'Clearance-Status': '1', 'Content-Type': 'application/json', 'Authorization': `Basic ${prodAuth}`
  }, b2b.payload);
  evidence.steps.clearance = {
    httpStatus: clearance.status, requestId: clearance.requestId,
    clearanceStatus: clearance.body?.clearanceStatus,
    validationStatus: clearance.body?.validationResults?.status,
    clearedInvoiceBytes: clearance.body?.clearedInvoice ? Buffer.from(clearance.body.clearedInvoice, 'base64').length : 0
  };
  let clearedXml = '';
  if (clearance.body?.clearedInvoice) {
    clearedXml = Buffer.from(clearance.body.clearedInvoice, 'base64').toString('utf8');
    writeFileSync(join(OUT, 'cleared-b2b-invoice.xml'), clearedXml, 'utf8');
  }

  const reporting = await post(`${baseUrl}/invoices/reporting/single`, {
    'Accept-Version': 'V2', 'Accept-Language': 'en', 'Clearance-Status': '0', 'Content-Type': 'application/json', 'Authorization': `Basic ${prodAuth}`
  }, b2c.payload);
  evidence.steps.reporting = {
    httpStatus: reporting.status, requestId: reporting.requestId,
    reportingStatus: reporting.body?.reportingStatus,
    errors: (reporting.body?.validationResults?.errorMessages || []).map((e: any) => `${e.code}: ${e.message}`)
  };

  const qr = extractQrFromXml(clearedXml || b2b.signedXml);
  const pdf = generateZatcaPdfA3Buffer({
    invoiceId: b2b.uuid.slice(0, 8).toUpperCase(),
    uuid: b2b.uuid,
    icv: b2b.icv,
    invoiceType: '388',
    orderId: 'SANDBOX-PROOF-001',
    issueTimestamp: new Date().toISOString(),
    supplyDate: new Date().toISOString().split('T')[0],
    sellerNameArabic: storeName,
    sellerVat: vatNumber,
    subtotal: '100.00',
    taxTotal: '15.00',
    grandTotal: '115.00',
    currency: 'SAR',
    qrCodeBase64: qr,
    xmlContent: clearedXml || b2b.signedXml,
    pih: b2b.pih,
    invoiceHash: b2b.invoiceHash
  });
  writeFileSync(join(OUT, 'invoice-bilingual.pdf'), pdf);
  evidence.artifacts = {
    signedXml: 'signed-b2b-invoice.xml',
    clearedXml: clearedXml ? 'cleared-b2b-invoice.xml' : null,
    pdfBytes: pdf.length,
    qrBase64Length: qr.length
  };
  writeFileSync(join(OUT, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  rmSync(workDir, { recursive: true, force: true });
}

main().catch((e) => { console.error('fatal', e); process.exit(1); });
