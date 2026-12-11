import QRCode from 'qrcode';
import {
  buildEmbeddedFont,
  glyphHex,
  loadTtf,
  resolveArabicFontPath,
  shapeBidiLine,
  textWidth
} from './pdf-fonts.js';

export interface InvoicePdfInput {
  invoiceId: string;
  uuid: string;
  icv: number;
  invoiceType: string;
  orderId: string;
  issueTimestamp: string;
  supplyDate: string;
  sellerNameArabic: string;
  sellerVat: string;
  subtotal: string;
  taxTotal: string;
  grandTotal: string;
  currency: string;
  qrCodeBase64: string;
  xmlContent: string;
  pih: string;
  invoiceHash: string;
  qrDataUrl?: string;
  status?: string;
  isDraftWatermark?: boolean;
}

function escapePdfString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '')
    .replace(/\n/g, ' ');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveBilingualInvoiceTitle(invoiceType: string): string {
  switch (invoiceType) {
    case 'simplified_tax_invoice':
    case '386':
      return 'فاتورة ضريبية مبسطة / Simplified Tax Invoice';
    case 'credit_note':
    case '381':
      return 'إشعار دائن / Credit Note';
    case 'debit_note':
    case '383':
      return 'إشعار مدين / Debit Note';
    default:
      // 'tax_invoice', UBL 388, and any unknown code: a standard tax invoice.
      // Labelling a B2B document "simplified" is a compliance error, so the
      // safe default is the standard title, not the simplified one.
      return 'فاتورة ضريبية / Tax Invoice';
  }
}

export function generateZatcaPdfA3Buffer(input: InvoicePdfInput): Buffer {
  const xmlBuffer = Buffer.from(input.xmlContent, 'utf-8');
  const titleLabel = resolveBilingualInvoiceTitle(input.invoiceType);
  const arabicTitle = titleLabel.includes('/') ? titleLabel.split('/')[0].trim() : titleLabel;

  const latinLines = [
    `Document Type: ${input.invoiceType}`,
    ...(input.isDraftWatermark ? [
      `*** DRAFT - AWAITING ZATCA CLEARANCE ***`,
      `NOTICE: Standard B2B invoice is awaiting clearance and cannot be issued to buyer.`
    ] : []),
    `Invoice ID: ${input.invoiceId}`,
    `Invoice UUID: ${input.uuid}`,
    `ICV: ${input.icv}`,
    `Order ID: ${input.orderId}`,
    `Seller VAT: ${input.sellerVat}`,
    `Issue Timestamp: ${input.issueTimestamp}`,
    `Supply Date: ${input.supplyDate}`,
    `Subtotal: ${input.subtotal} ${input.currency}`,
    `VAT 15%: ${input.taxTotal} ${input.currency}`,
    `Grand Total: ${input.grandTotal} ${input.currency}`,
    `PIH: ${input.pih}`,
    `Invoice Hash: ${input.invoiceHash}`
  ];

  // Arabic-capable embedded font. Without it the Arabic seller name and title
  // were emitted as Latin-1 mojibake.
  const arabicFont = loadTtf(resolveArabicFontPath());
  const usedGlyphs = new Map<number, number>();

  const shapeLine = (text: string) => {
    const glyphs = shapeBidiLine(text, arabicFont);
    for (const g of glyphs) usedGlyphs.set(g.gid, g.unicode);
    return glyphs;
  };

  const textOps: string[] = [];

  // Arabic header block, right aligned to the 555pt margin.
  // The embedded Arabic font carries no Latin capitals, so the currency code
  // is spelled out in Arabic on the Arabic lines.
  const arabicCurrency = input.currency === 'SAR' ? 'ريال' : input.currency;
  const headerRuns: Array<{ text: string; size: number; y: number }> = [
    { text: arabicTitle, size: 18, y: 795 },
    { text: input.sellerNameArabic, size: 13, y: 775 }
  ];
  // Labels and numbers are drawn as separate runs. Mixing Arabic and Latin
  // digits in one string pushed the colon and the number to the wrong side of
  // the label, so each row is an Arabic label right-aligned at the margin and a
  // Latin value right-aligned in its own column at x=340.
  const valueRows: Array<{ label: string; value: string; size: number; y: number }> = [
    { label: 'الرقم الضريبي', value: input.sellerVat, size: 10, y: 758 },
    { label: `الإجمالي شامل الضريبة بال${arabicCurrency}`, value: input.grandTotal, size: 11, y: 741 },
    { label: `ضريبة القيمة المضافة بال${arabicCurrency}`, value: input.taxTotal, size: 11, y: 726 }
  ];
  for (const run of headerRuns) {
    const glyphs = shapeLine(run.text);
    const width = textWidth(glyphs, arabicFont, run.size);
    const x = Math.max(40, 555 - width);
    textOps.push(`BT /F2 ${run.size} Tf 1 0 0 1 ${x.toFixed(2)} ${run.y} Tm <${glyphHex(glyphs)}> Tj ET`);
  }
  const helveticaWidth = (text: string, size: number) =>
    text.split('').reduce((sum, ch) => sum + (ch === '.' || ch === ',' ? 0.278 : 0.556), 0) * size;
  for (const row of valueRows) {
    const glyphs = shapeLine(row.label);
    const width = textWidth(glyphs, arabicFont, row.size);
    const labelX = Math.max(40, 555 - width);
    textOps.push(`BT /F2 ${row.size} Tf 1 0 0 1 ${labelX.toFixed(2)} ${row.y} Tm <${glyphHex(glyphs)}> Tj ET`);
    const valueX = 340 - helveticaWidth(row.value, row.size);
    textOps.push(`BT /F1 ${row.size} Tf 1 0 0 1 ${valueX.toFixed(2)} ${row.y} Tm (${escapePdfString(row.value)}) Tj ET`);
  }

  // Latin detail block.
  const latinOps: string[] = ['BT', '/F1 9 Tf', '40 690 Td', '14 TL'];
  for (const line of latinLines) {
    latinOps.push(`(${escapePdfString(line)}) Tj T*`);
  }
  latinOps.push('ET');
  textOps.push(latinOps.join('\n'));

  // TLV QR as a real image XObject, drawn bottom left.
  const qr = QRCode.create(input.qrCodeBase64, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const qrScale = 4;
  const quietZone = 4;
  const qrDimension = (moduleCount + quietZone * 2) * qrScale;
  const qrPixels = Buffer.alloc(qrDimension * qrDimension, 255);
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (!qr.modules.get(row, col)) continue;
      for (let dy = 0; dy < qrScale; dy++) {
        for (let dx = 0; dx < qrScale; dx++) {
          const px = (quietZone + col) * qrScale + dx;
          const py = (quietZone + row) * qrScale + dy;
          qrPixels[py * qrDimension + px] = 0;
        }
      }
    }
  }
  const qrDrawSize = 130;
  textOps.push(`q ${qrDrawSize} 0 0 ${qrDrawSize} 40 330 cm /QR Do Q`);
  textOps.push(`BT /F1 7 Tf 40 318 Td (ZATCA TLV QR) Tj ET`);

  const contentStreamData = Buffer.from(textOps.join('\n'), 'utf-8');

  const embedded = buildEmbeddedFont(arabicFont, 'NotoSansArabic', usedGlyphs);

  // Objects are assembled in order; binary streams are pushed as raw buffers.
  type PdfObject = { text?: string; binary?: Buffer; length?: number };
  const objects: PdfObject[] = [
    // 1 Catalog with EmbeddedFiles and AF (Associated Files) array for PDF/A-3
    { text: `<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(ZATCA_eInvoice.xml) 6 0 R] >> >> /AF [6 0 R] /MarkInfo << /Marked true >> >>` },
    // 2 Pages
    { text: `<< /Type /Pages /Kids [3 0 R] /Count 1 >>` },
    // 3 Page
    { text: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 11 0 R >> /XObject << /QR 13 0 R >> >> /Contents 5 0 R /AF [6 0 R] >>` },
    // 4 Helvetica
    { text: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>` },
    // 5 Content stream
    { binary: contentStreamData, length: contentStreamData.length },
    // 6 Filespec
    { text: `<< /Type /Filespec /F (ZATCA_eInvoice.xml) /UF (ZATCA_eInvoice.xml) /Desc (ZATCA Phase 2 Signed UBL 2.1 XML Invoice) /AFRelationship /Alternative /EF << /F 7 0 R /UF 7 0 R >> >>` },
    // 7 Embedded file stream
    { binary: xmlBuffer, length: xmlBuffer.length, text: undefined },
    // 8 FontFile2
    { binary: embedded.fontFile, length: embedded.fontFile.length },
    // 9 FontDescriptor
    { text: embedded.fontDescriptor.replace('@FONTFILE@', '8') },
    // 10 CIDFont
    { text: embedded.cidFont.replace('@DESCRIPTOR@', '9') },
    // 11 Type0 font
    { text: embedded.type0Font.replace('@CIDFONT@', '10').replace('@TOUNICODE@', '12') },
    // 12 ToUnicode CMap
    { binary: Buffer.from(embedded.toUnicode, 'utf-8'), length: Buffer.byteLength(embedded.toUnicode, 'utf-8') },
    // 13 QR image XObject
    { binary: qrPixels, length: qrPixels.length }
  ];

  const chunks: Buffer[] = [];
  const offsets: number[] = [0];
  let currentOffset = 0;
  const pushChunk = (buf: Buffer) => {
    chunks.push(buf);
    currentOffset += buf.length;
  };
  const pushString = (str: string) => pushChunk(Buffer.from(str, 'utf-8'));

  pushChunk(Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'binary'));

  const streamDictionary = (index: number, obj: PdfObject): string => {
    if (index === 7) {
      return `<< /Type /EmbeddedFile /Subtype /text#2Fxml /Params << /Size ${xmlBuffer.length} >> /Length ${xmlBuffer.length} >>`;
    }
    if (index === 8) {
      return `<< /Length ${embedded.fontFile.length} /Length1 ${embedded.fontFile.length} >>`;
    }
    if (index === 13) {
      return `<< /Type /XObject /Subtype /Image /Width ${qrDimension} /Height ${qrDimension} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${qrPixels.length} >>`;
    }
    return `<< /Length ${obj.length ?? 0} >>`;
  };

  objects.forEach((obj, i) => {
    const number = i + 1;
    offsets.push(currentOffset);
    if (obj.text !== undefined) {
      pushString(`${number} 0 obj\n${obj.text}\nendobj\n`);
    } else {
      pushString(`${number} 0 obj\n${streamDictionary(number, obj)}\nstream\n`);
      pushChunk(obj.binary!);
      pushString(`\nendstream\nendobj\n`);
    }
  });

  const xrefOffset = currentOffset;
  const totalObjects = offsets.length;
  let xrefTable = `xref\n0 ${totalObjects}\n0000000000 65535 f \n`;
  for (let i = 1; i < totalObjects; i++) {
    xrefTable += `${offsets[i].toString().padStart(10, '0')} 00000 n \n`;
  }
  pushString(xrefTable);
  pushString(`trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return Buffer.concat(chunks);
}

export function generateBilingualPrintableHtml(input: InvoicePdfInput): string {
  const titleBilingual = resolveBilingualInvoiceTitle(input.invoiceType);
  const xmlBase64 = Buffer.from(input.xmlContent, 'utf-8').toString('base64');
  const currency = input.currency || 'SAR';
  const isDraft = Boolean(input.isDraftWatermark);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(titleBilingual)} - ${escapeHtml(input.uuid)}</title>
  <style>
    :root {
      --bg: #f8fafc;
      --card: #ffffff;
      --text: #0f172a;
      --muted: #475569;
      --border: #e2e8f0;
      --accent: #0f766e;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    .invoice-container {
      max-width: 860px;
      margin: 0 auto;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 32px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid var(--accent);
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    .draft-banner {
      background: #fef2f2;
      border: 2px solid #ef4444;
      color: #991b1b;
      padding: 14px 18px;
      border-radius: 8px;
      margin-bottom: 20px;
      text-align: center;
      font-weight: 700;
    }
    .invoice-type-badge {
      display: inline-block;
      background: #f0fdfa;
      color: var(--accent);
      border: 1px solid #99f6e4;
      padding: 6px 14px;
      border-radius: 6px;
      font-weight: 700;
      font-size: 1.05rem;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }
    .box {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 14px;
    }
    .box-label {
      font-size: 0.85rem;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .box-value {
      font-weight: 600;
      word-break: break-all;
    }
    .ltr {
      direction: ltr;
      text-align: left;
      font-family: monospace;
    }
    table.financial-summary {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 24px;
    }
    table.financial-summary th,
    table.financial-summary td {
      border: 1px solid var(--border);
      padding: 12px;
      text-align: right;
    }
    table.financial-summary th {
      background: #f1f5f9;
    }
    .grand-total-row {
      font-weight: 700;
      background: #f0fdfa;
    }
    .crypto-stamp {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 16px;
      background: #f8fafc;
    }
    .download-xml {
      display: inline-block;
      margin-top: 12px;
      padding: 8px 14px;
      background: var(--accent);
      color: #ffffff;
      text-decoration: none;
      border-radius: 6px;
      font-weight: 600;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .invoice-container { border: none; padding: 0; }
    }
  </style>
</head>
<body>
  <main class="invoice-container">
    ${isDraft ? `
    <div class="draft-banner">
      <div style="font-size: 1.1rem; margin-bottom: 4px;">مسودة بانتظار اعتماد فاتورة من هيئة الزكاة (DRAFT - AWAITING ZATCA CLEARANCE)</div>
      <div style="font-size: 0.85rem; font-weight: normal; color: #7f1d1d;">
        وفق متطلبات المرحلة الثانية، لا يجوز تسليم فاتورة ضريبية B2B للمشتري قبل إتمام الاعتماد وتضمين الختم المشفر من منصة هيئة الزكاة والضريبة والجمارك.
      </div>
    </div>
    ` : ''}
    <header class="header">
      <div>
        <div class="invoice-type-badge">${escapeHtml(titleBilingual)}</div>
        <h1>${escapeHtml(input.sellerNameArabic)}</h1>
        <p>الرقم الضريبي للمورد / Seller VAT: <span class="ltr">${escapeHtml(input.sellerVat)}</span></p>
      </div>
      <div style="display: flex; gap: 16px; align-items: center;">
        ${input.qrDataUrl ? `
        <div style="position: relative; display: inline-block;">
          <img src="${input.qrDataUrl}" alt="ZATCA QR Code" style="width: 100px; height: 100px; border: 1px solid var(--border); border-radius: 6px; padding: 4px; background: white; ${isDraft ? 'filter: blur(1px) opacity(0.6);' : ''}" />
          ${isDraft ? `
          <div style="position: absolute; inset: 0; background: rgba(254, 242, 242, 0.9); border: 1.5px dashed #dc2626; border-radius: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-weight: 800; color: #991b1b; font-size: 0.72rem; text-align: center; padding: 2px; line-height: 1.3;">
            <span>مسودة</span>
            <span>AWAITING</span>
            <span>CLEARANCE</span>
          </div>
          ` : ''}
        </div>
        ` : ''}
        <div class="ltr">
          <div><strong>Order ID:</strong> ${escapeHtml(input.orderId)}</div>
          <div><strong>ICV:</strong> ${escapeHtml(String(input.icv))}</div>
          <div><strong>Issue Timestamp:</strong> ${escapeHtml(input.issueTimestamp)}</div>
          <div><strong>Supply Date:</strong> ${escapeHtml(input.supplyDate)}</div>
        </div>
      </div>
    </header>

    <section class="grid">
      <div class="box">
        <div class="box-label">معرف الفاتورة العالمي / Invoice UUID</div>
        <div class="box-value ltr">${escapeHtml(input.uuid)}</div>
      </div>
      <div class="box">
        <div class="box-label">عداد الفاتورة / Invoice Counter Value (ICV)</div>
        <div class="box-value ltr">${escapeHtml(String(input.icv))}</div>
      </div>
      <div class="box">
        <div class="box-label">رقم الطلب / Order ID</div>
        <div class="box-value ltr">${escapeHtml(input.orderId)}</div>
      </div>
      <div class="box">
        <div class="box-label">تاريخ ووقت الإصدار / Issue Timestamp</div>
        <div class="box-value ltr">${escapeHtml(input.issueTimestamp)}</div>
      </div>
    </section>

    <section>
      <h2>الملخص المالي / Financial Summary</h2>
      <table class="financial-summary">
        <thead>
          <tr>
            <th>البيان / Description</th>
            <th>المبلغ / Amount (${escapeHtml(currency)})</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>المجموع الفرعي (غير شامل الضريبة) / Subtotal</td>
            <td class="ltr">${escapeHtml(input.subtotal)} ${escapeHtml(currency)}</td>
          </tr>
          <tr>
            <td>ضريبة القيمة المضافة (15%) / VAT 15%</td>
            <td class="ltr">${escapeHtml(input.taxTotal)} ${escapeHtml(currency)}</td>
          </tr>
          <tr class="grand-total-row">
            <td>الإجمالي شامل الضريبة / Grand Total</td>
            <td class="ltr">${escapeHtml(input.grandTotal)} ${escapeHtml(currency)}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="crypto-stamp">
      <h2>الختم الرقمي لهيئة الزكاة والضريبة والجمارك / ZATCA Cryptographic Stamp</h2>
      <div class="box-label">تجزئة الفاتورة / Invoice Hash (SHA-256)</div>
      <div class="box-value ltr">${escapeHtml(input.invoiceHash)}</div>
      <div class="box-label" style="margin-top:10px;">تجزئة الفاتورة السابقة / Previous Invoice Hash (PIH)</div>
      <div class="box-value ltr">${escapeHtml(input.pih)}</div>
      <div class="box-label" style="margin-top:10px;">حمولة رمز الاستجابة السريعة / TLV QR Base64 Payload</div>
      <div class="box-value ltr">${escapeHtml(input.qrCodeBase64)}</div>
      <div>
        <a class="download-xml" download="ZATCA_eInvoice_${escapeHtml(input.uuid)}.xml" href="data:application/xml;base64,${xmlBase64}">
          تحميل ملف XML المدمج / Download Embedded ZATCA XML
        </a>
      </div>
    </section>
  </main>
</body>
</html>`;
}
