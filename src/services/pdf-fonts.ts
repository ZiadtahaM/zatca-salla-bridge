import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Minimal TrueType reader + PDF Type0 (Identity-H) font writer, plus a tiny
 * Arabic shaper. The previous PDF writer could only draw Latin-1 text with the
 * built-in Helvetica font, so every Arabic string came out as mojibake. This
 * module embeds a real Arabic-capable TTF and maps characters to glyph ids.
 */

export interface TtfFont {
  bytes: Buffer;
  unitsPerEm: number;
  numGlyphs: number;
  advanceWidths: number[];
  cmap: Map<number, number>;
  bbox: [number, number, number, number];
  ascent: number;
  descent: number;
}

function readTables(buf: Buffer): Map<string, { offset: number; length: number }> {
  const numTables = buf.readUInt16BE(4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16;
    const tag = buf.toString('ascii', base, base + 4);
    tables.set(tag, { offset: buf.readUInt32BE(base + 8), length: buf.readUInt32BE(base + 12) });
  }
  return tables;
}

function parseCmapFormat4(buf: Buffer, off: number): Map<number, number> {
  const map = new Map<number, number>();
  const segCount = buf.readUInt16BE(off + 6) / 2;
  const endBase = off + 14;
  const startBase = endBase + segCount * 2 + 2;
  const deltaBase = startBase + segCount * 2;
  const rangeBase = deltaBase + segCount * 2;
  for (let s = 0; s < segCount; s++) {
    const end = buf.readUInt16BE(endBase + s * 2);
    const start = buf.readUInt16BE(startBase + s * 2);
    const delta = buf.readInt16BE(deltaBase + s * 2);
    const rangeOffset = buf.readUInt16BE(rangeBase + s * 2);
    if (start === 0xffff) continue;
    for (let c = start; c <= end; c++) {
      let gid: number;
      if (rangeOffset === 0) {
        gid = (c + delta) & 0xffff;
      } else {
        const idx = rangeBase + s * 2 + rangeOffset + (c - start) * 2;
        if (idx + 1 >= buf.length) continue;
        gid = buf.readUInt16BE(idx);
        if (gid !== 0) gid = (gid + delta) & 0xffff;
      }
      if (gid) map.set(c, gid);
    }
  }
  return map;
}

function parseCmapFormat12(buf: Buffer, off: number): Map<number, number> {
  const map = new Map<number, number>();
  const nGroups = buf.readUInt32BE(off + 12);
  for (let g = 0; g < nGroups; g++) {
    const base = off + 16 + g * 12;
    const start = buf.readUInt32BE(base);
    const end = buf.readUInt32BE(base + 4);
    const startGid = buf.readUInt32BE(base + 8);
    for (let c = start; c <= end && c - start < 65536; c++) {
      map.set(c, startGid + (c - start));
    }
  }
  return map;
}

export function loadTtf(path: string): TtfFont {
  const buf = readFileSync(path);
  const tables = readTables(buf);
  const head = tables.get('head');
  const hhea = tables.get('hhea');
  const maxp = tables.get('maxp');
  const hmtx = tables.get('hmtx');
  const cmapTable = tables.get('cmap');
  if (!head || !hhea || !maxp || !hmtx || !cmapTable) {
    throw new Error(`Unsupported TTF: missing required tables in ${path}`);
  }

  const unitsPerEm = buf.readUInt16BE(head.offset + 18);
  const bbox: [number, number, number, number] = [
    buf.readInt16BE(head.offset + 36),
    buf.readInt16BE(head.offset + 38),
    buf.readInt16BE(head.offset + 40),
    buf.readInt16BE(head.offset + 42)
  ];
  const numGlyphs = buf.readUInt16BE(maxp.offset + 4);
  const numberOfHMetrics = buf.readUInt16BE(hhea.offset + 34);
  const ascent = buf.readInt16BE(hhea.offset + 4);
  const descent = buf.readInt16BE(hhea.offset + 6);

  const advanceWidths: number[] = [];
  for (let i = 0; i < numGlyphs; i++) {
    if (i < numberOfHMetrics) {
      advanceWidths.push(buf.readUInt16BE(hmtx.offset + i * 4));
    } else {
      advanceWidths.push(advanceWidths[numberOfHMetrics - 1] ?? unitsPerEm);
    }
  }

  // Pick a Unicode cmap: prefer (3,10) format 12, else (3,1) format 4.
  const numSubtables = buf.readUInt16BE(cmapTable.offset + 2);
  let best: { format: number; offset: number } | null = null;
  for (let i = 0; i < numSubtables; i++) {
    const rec = cmapTable.offset + 4 + i * 8;
    const platform = buf.readUInt16BE(rec);
    const encoding = buf.readUInt16BE(rec + 2);
    const sub = cmapTable.offset + buf.readUInt32BE(rec + 4);
    const format = buf.readUInt16BE(sub);
    if (platform === 3 && encoding === 10 && format === 12) best = { format, offset: sub };
    else if (platform === 3 && encoding === 1 && format === 4 && !best) best = { format, offset: sub };
  }
  if (!best) throw new Error(`No usable Unicode cmap in ${path}`);

  const cmap = best.format === 12 ? parseCmapFormat12(buf, best.offset) : parseCmapFormat4(buf, best.offset);

  return { bytes: buf, unitsPerEm, numGlyphs, advanceWidths, cmap, bbox, ascent, descent };
}

/**
 * Arabic joining classes. D = dual joining, R = right joining, U = non joining,
 * T = transparent (diacritics, which do not break joining).
 */
const JOINING: Record<string, 'D' | 'R' | 'U' | 'T'> = {
  '\u0621': 'U', '\u0622': 'R', '\u0623': 'R', '\u0624': 'R', '\u0625': 'R', '\u0626': 'D',
  '\u0627': 'R', '\u0628': 'D', '\u0629': 'R', '\u062A': 'D', '\u062B': 'D', '\u062C': 'D',
  '\u062D': 'D', '\u062E': 'D', '\u062F': 'R', '\u0630': 'R', '\u0631': 'R', '\u0632': 'R',
  '\u0633': 'D', '\u0634': 'D', '\u0635': 'D', '\u0636': 'D', '\u0637': 'D', '\u0638': 'D',
  '\u0639': 'D', '\u063A': 'D', '\u0640': 'D', '\u0641': 'D', '\u0642': 'D', '\u0643': 'D',
  '\u0644': 'D', '\u0645': 'D', '\u0646': 'D', '\u0647': 'D', '\u0648': 'R', '\u0649': 'D',
  '\u064A': 'D', '\u064B': 'T', '\u064C': 'T', '\u064D': 'T', '\u064E': 'T', '\u064F': 'T',
  '\u0650': 'T', '\u0651': 'T', '\u0652': 'T', '\u0670': 'T', '\u0671': 'R', '\u067E': 'D',
  '\u0686': 'D', '\u0698': 'R', '\u06A9': 'D', '\u06AF': 'D', '\u06CC': 'D'
};

// base letter -> [isolated, final, initial, medial] presentation forms
const FORMS: Record<string, [number, number, number, number]> = {
  '\u0621': [0xFE80, 0xFE80, 0xFE80, 0xFE80],
  '\u0622': [0xFE81, 0xFE82, 0xFE81, 0xFE82],
  '\u0623': [0xFE83, 0xFE84, 0xFE83, 0xFE84],
  '\u0624': [0xFE85, 0xFE86, 0xFE85, 0xFE86],
  '\u0625': [0xFE87, 0xFE88, 0xFE87, 0xFE88],
  '\u0626': [0xFE89, 0xFE8A, 0xFE8B, 0xFE8C],
  '\u0627': [0xFE8D, 0xFE8E, 0xFE8D, 0xFE8E],
  '\u0628': [0xFE8F, 0xFE90, 0xFE91, 0xFE92],
  '\u0629': [0xFE93, 0xFE94, 0xFE93, 0xFE94],
  '\u062A': [0xFE95, 0xFE96, 0xFE97, 0xFE98],
  '\u062B': [0xFE99, 0xFE9A, 0xFE9B, 0xFE9C],
  '\u062C': [0xFE9D, 0xFE9E, 0xFE9F, 0xFEA0],
  '\u062D': [0xFEA1, 0xFEA2, 0xFEA3, 0xFEA4],
  '\u062E': [0xFEA5, 0xFEA6, 0xFEA7, 0xFEA8],
  '\u062F': [0xFEA9, 0xFEAA, 0xFEA9, 0xFEAA],
  '\u0630': [0xFEAB, 0xFEAC, 0xFEAB, 0xFEAC],
  '\u0631': [0xFEAD, 0xFEAE, 0xFEAD, 0xFEAE],
  '\u0632': [0xFEAF, 0xFEB0, 0xFEAF, 0xFEB0],
  '\u0633': [0xFEB1, 0xFEB2, 0xFEB3, 0xFEB4],
  '\u0634': [0xFEB5, 0xFEB6, 0xFEB7, 0xFEB8],
  '\u0635': [0xFEB9, 0xFEBA, 0xFEBB, 0xFEBC],
  '\u0636': [0xFEBD, 0xFEBE, 0xFEBF, 0xFEC0],
  '\u0637': [0xFEC1, 0xFEC2, 0xFEC3, 0xFEC4],
  '\u0638': [0xFEC5, 0xFEC6, 0xFEC7, 0xFEC8],
  '\u0639': [0xFEC9, 0xFECA, 0xFECB, 0xFECC],
  '\u063A': [0xFECD, 0xFECE, 0xFECF, 0xFED0],
  '\u0641': [0xFED1, 0xFED2, 0xFED3, 0xFED4],
  '\u0642': [0xFED5, 0xFED6, 0xFED7, 0xFED8],
  '\u0643': [0xFED9, 0xFEDA, 0xFEDB, 0xFEDC],
  '\u0644': [0xFEDD, 0xFEDE, 0xFEDF, 0xFEE0],
  '\u0645': [0xFEE1, 0xFEE2, 0xFEE3, 0xFEE4],
  '\u0646': [0xFEE5, 0xFEE6, 0xFEE7, 0xFEE8],
  '\u0647': [0xFEE9, 0xFEEA, 0xFEEB, 0xFEEC],
  '\u0648': [0xFEED, 0xFEEE, 0xFEED, 0xFEEE],
  '\u0649': [0xFEEF, 0xFEF0, 0xFEEF, 0xFEF0],
  '\u064A': [0xFEF1, 0xFEF2, 0xFEF3, 0xFEF4]
};

// lam + alef ligatures
const LAM_ALEF: Record<string, number> = {
  '\u0622': 0xFEF5, '\u0623': 0xFEF7, '\u0625': 0xFEF9, '\u0627': 0xFEFB
};

export interface ShapedGlyph {
  gid: number;
  /** Unicode code point the glyph should extract back to. */
  unicode: number;
}

function formFor(char: string, joinPrev: boolean, joinNext: boolean): number {
  const forms = FORMS[char];
  if (!forms) return char.codePointAt(0)!;
  if (joinPrev && joinNext) return forms[3];
  if (joinPrev) return forms[1];
  if (joinNext) return forms[2];
  return forms[0];
}

/** Shapes one logical-order Arabic run into presentation forms (visual order). */
function shapeArabicRun(run: string): ShapedGlyph[] {
  const chars = Array.from(run);
  const out: ShapedGlyph[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cls = JOINING[ch];

    if (ch === '\u0644' && i + 1 < chars.length && LAM_ALEF[chars[i + 1]]) {
      const prev = [...chars.slice(0, i)].reverse().find((c) => JOINING[c] !== 'T');
      const joinsPrev = !!prev && (JOINING[prev] === 'D');
      const ligature = LAM_ALEF[chars[i + 1]] + (joinsPrev ? 1 : 0);
      out.push({ gid: -1, unicode: ligature });
      i++;
      continue;
    }

    if (!cls) {
      out.push({ gid: -1, unicode: ch.codePointAt(0)! });
      continue;
    }
    if (cls === 'T') {
      out.push({ gid: -1, unicode: ch.codePointAt(0)! });
      continue;
    }

    const prev = [...chars.slice(0, i)].reverse().find((c) => JOINING[c] !== 'T');
    const next = chars.slice(i + 1).find((c) => JOINING[c] !== 'T');
    const joinPrev = !!prev && JOINING[prev] === 'D';
    const joinNext = !!next && (JOINING[next] === 'D' || JOINING[next] === 'R');
    out.push({ gid: -1, unicode: formFor(ch, joinPrev, joinNext) });
  }

  return out;
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const RTL_RUN_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Turns a mixed Arabic/Latin string into glyphs in visual order for a
 * right-to-left line: Arabic runs are shaped then reversed, Latin and digit
 * runs keep their internal order but the run order is reversed.
 */
export function shapeBidiLine(text: string, font: TtfFont): ShapedGlyph[] {
  const chars = Array.from(text);
  type Run = { rtl: boolean; text: string };
  const runs: Run[] = [];
  for (const ch of chars) {
    const rtl = RTL_RUN_RE.test(ch);
    const last = runs[runs.length - 1];
    if (last && last.rtl === rtl) last.text += ch;
    else runs.push({ rtl, text: ch });
  }

  const visual: ShapedGlyph[] = [];
  for (const run of [...runs].reverse()) {
    if (run.rtl) {
      const shaped = shapeArabicRun(run.text);
      for (const g of [...shaped].reverse()) visual.push(g);
    } else {
      for (const ch of Array.from(run.text)) visual.push({ gid: -1, unicode: ch.codePointAt(0)! });
    }
  }

  return visual.map((g) => {
    const cp = g.unicode;
    const gid = font.cmap.get(cp) ?? font.cmap.get(0x3f) ?? 0;
    return { gid, unicode: g.unicode };
  });
}

export function textWidth(glyphs: ShapedGlyph[], font: TtfFont, size: number): number {
  let total = 0;
  for (const g of glyphs) total += font.advanceWidths[g.gid] ?? font.unitsPerEm;
  return (total * size) / font.unitsPerEm;
}

/** Hex string of 2-byte glyph ids for an Identity-H encoded show-text operand. */
export function glyphHex(glyphs: ShapedGlyph[]): string {
  return glyphs.map((g) => g.gid.toString(16).padStart(4, '0')).join('');
}

export function buildToUnicodeCMap(font: TtfFont, used: Map<number, number>): string {
  const entries: string[] = [];
  for (const [gid, cp] of [...used.entries()].sort((a, b) => a[0] - b[0])) {
    entries.push(`<${gid.toString(16).padStart(4, '0')}> <${cp.toString(16).padStart(4, '0')}>`);
  }
  const header = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
`;
  const body: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    body.push(`${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar`);
  }
  return `${header}${body.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`;
}

export interface EmbeddedFontObjects {
  fontFile: Buffer;
  fontDescriptor: string;
  cidFont: string;
  type0Font: string;
  toUnicode: string;
}

export function buildEmbeddedFont(
  font: TtfFont,
  baseName: string,
  used: Map<number, number>
): EmbeddedFontObjects {
  const scale = 1000 / font.unitsPerEm;
  const widthEntries: string[] = [];
  for (const gid of [...used.keys()].sort((a, b) => a - b)) {
    const w = Math.round((font.advanceWidths[gid] ?? font.unitsPerEm) * scale);
    widthEntries.push(`${gid} [${w}]`);
  }

  const fontFile = font.bytes;
  const bbox = font.bbox.map((v) => Math.round(v * scale)).join(' ');

  const fontDescriptor =
    `<< /Type /FontDescriptor /FontName /${baseName} /Flags 4 ` +
    `/FontBBox [${bbox}] /ItalicAngle 0 /Ascent ${Math.round(font.ascent * scale)} ` +
    `/Descent ${Math.round(font.descent * scale)} /CapHeight 700 /StemV 80 ` +
    `/FontFile2 @FONTFILE@ 0 R >>`;

  const cidFont =
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${baseName} ` +
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
    `/FontDescriptor @DESCRIPTOR@ 0 R /DW 1000 /W [${widthEntries.join(' ')}] /CIDToGIDMap /Identity >>`;

  const type0Font =
    `<< /Type /Font /Subtype /Type0 /BaseFont /${baseName} /Encoding /Identity-H ` +
    `/DescendantFonts [@CIDFONT@ 0 R] /ToUnicode @TOUNICODE@ 0 R >>`;

  return {
    fontFile,
    fontDescriptor,
    cidFont,
    type0Font,
    toUnicode: buildToUnicodeCMap(font, used)
  };
}

/** Default font location: shipped asset, overridable for tests and deployments. */
export function resolveArabicFontPath(): string {
  if (process.env.PDF_ARABIC_FONT_PATH) return process.env.PDF_ARABIC_FONT_PATH;
  const candidates = [
    join(process.cwd(), 'assets', 'fonts', 'NotoSansArabic-Regular.ttf'),
    join(__dirname, '..', '..', 'assets', 'fonts', 'NotoSansArabic-Regular.ttf')
  ];
  for (const candidate of candidates) {
    try {
      readFileSync(candidate);
      return candidate;
    } catch {
      // try next
    }
  }
  return candidates[0];
}

export function isArabicText(text: string): boolean {
  return ARABIC_RE.test(text);
}
