import zlib from "zlib";

export interface ExtractedInvoiceLineItem {
  description: string;
  hsnSacCode?: string;
  quantity: number;
  rate: number;
  taxableAmount: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
}

export interface InvoiceExtractionResult {
  extractionMethod: "CSV_PARSER" | "SPREADSHEET_PARSER" | "PDF_TEXT" | "AI_VISION" | "OCR_HEURISTIC";
  extractionStatus: "EXTRACTED" | "NEEDS_REVIEW" | "FAILED";
  confidenceScore: number;
  rawText: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  partyName?: string;
  partyGstin?: string;
  placeOfSupply?: string;
  subtotal: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  totalAmount: number;
  lineItems: ExtractedInvoiceLineItem[];
  warnings: string[];
}

const GSTIN_REGEX = /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1})\b/g;

function parseNumber(val?: string | number | null): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const cleaned = String(val)
    .replace(/\b(?:INR|Rs\.?)\s*/gi, "")
    .replace(/[₹,\s]/g, "")
    .replace(/[^0-9.-]/g, "");
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function normalizeDate(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split("T")[0];
  }
  return undefined;
}

/**
 * Shared text-based GST & invoice metadata extractor (used by PDF text, CSV text, and AI OCR outputs).
 */
export function extractInvoiceFieldsFromText(
  text: string,
  fileName: string
): Omit<InvoiceExtractionResult, "extractionMethod" | "extractionStatus"> & { warnings: string[] } {
  const warnings: string[] = [];
  const gstins = Array.from(new Set(text.toUpperCase().match(GSTIN_REGEX) || []));
  const partyGstin = gstins[0];

  const invNoMatch =
    text.match(/(?:Invoice\s*(?:No|Number|#)|Bill\s*(?:No|Number|#)|Inv\s*#)\s*[:\-]?\s*([A-Z0-9\/\-_]{3,32})/i) ||
    fileName.match(/((?:INV|BILL|PO|TAX)[-_][A-Z0-9\-_]{2,20})/i);
  const invoiceNumber = invNoMatch?.[1]?.trim();

  const dateMatch = text.match(
    /(?:Invoice\s*Date|Bill\s*Date|Dated|Date)\s*[:\-]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})/i
  );
  const invoiceDate = normalizeDate(dateMatch?.[1]);

  const partyMatch = text.match(
    /(?:Supplier|Vendor|Seller|From|Customer|Buyer|Bill\s*To|M\/s\.?)\s*[:\-]\s*([^\r\n,;|]{3,80})/i
  );
  const partyName = partyMatch?.[1]
    ?.split(/\s+(?:GSTIN|Place\s+of\s+Supply|Bill\s+To|Invoice\s+Date|Invoice\s+No|Address|State)\b/i)[0]
    ?.trim();

  const posMatch = text.match(/(?:Place\s*of\s*Supply|State)\s*[:\-]\s*([A-Za-z\s]{3,40})/i);
  const placeOfSupply = posMatch?.[1]?.trim();

  const subtotalMatch = text.match(/(?:Taxable\s*(?:Value|Amount)|Sub\s*Total|Subtotal)\s*[:\-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i);
  const cgstMatch = text.match(/\bCGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*(?::|\bINR\b|\bRs\.?|₹|\s)\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i);
  const sgstMatch = text.match(/\bSGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*(?::|\bINR\b|\bRs\.?|₹|\s)\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i);
  const igstMatch = text.match(/\bIGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*(?::|\bINR\b|\bRs\.?|₹|\s)\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i);
  const cessMatch = text.match(/\bCESS(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*(?::|\bINR\b|\bRs\.?|₹|\s)\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i);
  const totalMatch = text.match(
    /(?:Grand\s*Total|Invoice\s*Total|Net\s*Payable|Total\s*Amount|Total)\s*[:\-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+\.?\d*)/i
  );

  const cgstAmount = parseNumber(cgstMatch?.[1]);
  const sgstAmount = parseNumber(sgstMatch?.[1]);
  const igstAmount = parseNumber(igstMatch?.[1]);
  const cessAmount = parseNumber(cessMatch?.[1]);
  let subtotal = parseNumber(subtotalMatch?.[1]);
  let totalAmount = parseNumber(totalMatch?.[1]);

  if (totalAmount === 0 && subtotal > 0) {
    totalAmount = subtotal + cgstAmount + sgstAmount + igstAmount + cessAmount;
  }
  if (subtotal === 0 && totalAmount > 0) {
    subtotal = Math.max(0, totalAmount - cgstAmount - sgstAmount - igstAmount - cessAmount);
  }

  let confidence = 0.15;
  if (invoiceNumber) confidence += 0.2;
  if (invoiceDate) confidence += 0.15;
  if (partyGstin) confidence += 0.2;
  if (partyName) confidence += 0.1;
  if (totalAmount > 0) confidence += 0.2;
  confidence = Math.min(1, Number(confidence.toFixed(2)));

  if (!invoiceNumber) warnings.push("Invoice number could not be detected automatically.");
  if (!partyGstin) warnings.push("GSTIN was not detected; please verify party tax registration.");
  if (totalAmount === 0) warnings.push("Invoice total amount could not be extracted; enter manually.");

  return {
    confidenceScore: confidence,
    rawText: text.slice(0, 15000),
    invoiceNumber,
    invoiceDate,
    partyName,
    partyGstin,
    placeOfSupply,
    subtotal,
    cgstAmount,
    sgstAmount,
    igstAmount,
    cessAmount,
    totalAmount,
    lineItems: [],
    warnings,
  };
}

/**
 * Simple RFC-4180 CSV parser supporting quoted commas.
 */
function parseCsvLines(csvText: string): string[][] {
  const rows: string[][] = [];
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  for (const line of lines) {
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

function extractFromRows(rows: string[][], fileName: string, method: "CSV_PARSER" | "SPREADSHEET_PARSER"): InvoiceExtractionResult {
  if (rows.length === 0) {
    return {
      extractionMethod: method,
      extractionStatus: "NEEDS_REVIEW",
      confidenceScore: 0,
      rawText: "",
      subtotal: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      cessAmount: 0,
      totalAmount: 0,
      lineItems: [],
      warnings: ["No rows found in uploaded spreadsheet/CSV."],
    };
  }

  const rawText = rows.map((r) => r.join(", ")).join("\n");
  const headers = rows[0].map((h) => h.toLowerCase().trim());

  const findCol = (patterns: string[]) =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));

  const colInv = findCol(["invoice no", "invoice #", "inv no", "bill no", "invoice number"]);
  const colDate = findCol(["date", "dated"]);
  const colParty = findCol(["supplier", "vendor", "customer", "party", "buyer", "seller", "name"]);
  const colGstin = findCol(["gstin", "gst no", "tax id"]);
  const colDesc = findCol(["description", "item", "particular", "product", "service"]);
  const colHsn = findCol(["hsn", "sac"]);
  const colQty = findCol(["qty", "quantity"]);
  const colRate = findCol(["rate", "unit price", "price"]);
  const colSubtotal = findCol(["taxable", "subtotal", "sub total", "base amount"]);
  const colCgst = findCol(["cgst"]);
  const colSgst = findCol(["sgst"]);
  const colIgst = findCol(["igst"]);
  const colCess = findCol(["cess"]);
  const colGstRate = findCol(["gst %", "gst rate", "tax rate", "tax %"]);
  const colTotal = findCol(["total", "grand total", "net amount", "amount"]);
  const colPos = findCol(["place of supply", "state"]);

  const dataRows = rows.slice(1);
  if (dataRows.length === 0 || (colTotal === -1 && colSubtotal === -1)) {
    const textResult = extractInvoiceFieldsFromText(rawText, fileName);
    return {
      extractionMethod: method,
      extractionStatus: textResult.confidenceScore >= 0.6 ? "EXTRACTED" : "NEEDS_REVIEW",
      ...textResult,
    };
  }

  let subtotal = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  let cessAmount = 0;
  let totalAmount = 0;
  const lineItems: ExtractedInvoiceLineItem[] = [];

  for (const r of dataRows) {
    const rowSubtotal = colSubtotal >= 0 ? parseNumber(r[colSubtotal]) : 0;
    const rowCgst = colCgst >= 0 ? parseNumber(r[colCgst]) : 0;
    const rowSgst = colSgst >= 0 ? parseNumber(r[colSgst]) : 0;
    const rowIgst = colIgst >= 0 ? parseNumber(r[colIgst]) : 0;
    const rowCess = colCess >= 0 ? parseNumber(r[colCess]) : 0;
    const rowTotal = colTotal >= 0 ? parseNumber(r[colTotal]) : rowSubtotal + rowCgst + rowSgst + rowIgst + rowCess;
    const qty = colQty >= 0 ? parseNumber(r[colQty]) || 1 : 1;
    const rate = colRate >= 0 ? parseNumber(r[colRate]) : rowSubtotal / qty;
    const gstRate = colGstRate >= 0 ? parseNumber(r[colGstRate]) : 0;

    if (rowSubtotal === 0 && rowTotal === 0) continue;

    const effSub = rowSubtotal || Math.max(0, rowTotal - rowCgst - rowSgst - rowIgst - rowCess);
    subtotal += effSub;
    cgstAmount += rowCgst;
    sgstAmount += rowSgst;
    igstAmount += rowIgst;
    cessAmount += rowCess;
    totalAmount += rowTotal || effSub + rowCgst + rowSgst + rowIgst + rowCess;

    lineItems.push({
      description: (colDesc >= 0 && r[colDesc]) || "Imported Line Item",
      hsnSacCode: colHsn >= 0 ? r[colHsn] : undefined,
      quantity: qty,
      rate,
      taxableAmount: effSub,
      gstRate,
      cgstAmount: rowCgst,
      sgstAmount: rowSgst,
      igstAmount: rowIgst,
      totalAmount: rowTotal || effSub + rowCgst + rowSgst + rowIgst + rowCess,
    });
  }

  const first = dataRows[0];
  const invoiceNumber = colInv >= 0 ? first[colInv] || undefined : undefined;
  const invoiceDate = colDate >= 0 ? normalizeDate(first[colDate]) : undefined;
  const partyName = colParty >= 0 ? first[colParty] || undefined : undefined;
  const partyGstin = colGstin >= 0 ? first[colGstin]?.toUpperCase() || undefined : undefined;
  const placeOfSupply = colPos >= 0 ? first[colPos] || undefined : undefined;

  const warnings: string[] = [];
  if (!invoiceNumber) warnings.push("Invoice number column missing or blank.");
  if (!partyGstin) warnings.push("GSTIN column missing or blank.");
  if (lineItems.length === 0) warnings.push("No valid invoice amount rows detected.");

  const confidenceScore = Math.min(
    1,
    Number(
      (
        0.2 +
        (invoiceNumber ? 0.2 : 0) +
        (invoiceDate ? 0.15 : 0) +
        (partyGstin ? 0.15 : 0) +
        (partyName ? 0.1 : 0) +
        (totalAmount > 0 ? 0.2 : 0)
      ).toFixed(2)
    )
  );

  return {
    extractionMethod: method,
    extractionStatus: confidenceScore >= 0.7 && totalAmount > 0 ? "EXTRACTED" : "NEEDS_REVIEW",
    confidenceScore,
    rawText: rawText.slice(0, 15000),
    invoiceNumber,
    invoiceDate,
    partyName,
    partyGstin,
    placeOfSupply,
    subtotal: Number(subtotal.toFixed(2)),
    cgstAmount: Number(cgstAmount.toFixed(2)),
    sgstAmount: Number(sgstAmount.toFixed(2)),
    igstAmount: Number(igstAmount.toFixed(2)),
    cessAmount: Number(cessAmount.toFixed(2)),
    totalAmount: Number(totalAmount.toFixed(2)),
    lineItems,
    warnings,
  };
}

/**
 * Minimal zero-dependency XLSX ZIP reader using Node built-in zlib to read sharedStrings + sheet1.
 */
function unzipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break; // Local file header signature
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const fileName = buffer.subarray(offset + 30, offset + 30 + fileNameLen).toString("utf8");
    const dataStart = offset + 30 + fileNameLen + extraLen;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    if (compressedSize > 0) {
      try {
        if (compressionMethod === 0) entries.set(fileName, raw);
        else if (compressionMethod === 8) entries.set(fileName, zlib.inflateRawSync(raw));
      } catch {
        // Ignore malformed entry
      }
    }
    offset = dataStart + compressedSize;
  }
  return entries;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractRowsFromXlsx(buffer: Buffer): string[][] {
  const entries = unzipEntries(buffer);
  const sharedStringsXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const siMatches = sharedStringsXml.match(/<si>[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const texts = Array.from(si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(""));
    }
  }

  const sheetXml =
    entries.get("xl/worksheets/sheet1.xml")?.toString("utf8") ||
    Array.from(entries.entries()).find(([k]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))?.[1]?.toString("utf8") ||
    "";
  if (!sheetXml) return [];

  const rows: string[][] = [];
  const rowMatches = sheetXml.match(/<row[^>]*>[\s\S]*?<\/row>/g) || [];
  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowXml)) !== null) {
      const attrs = m[1];
      const body = m[2];
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const cellType = typeMatch?.[1];
      const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
      const tMatch = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
      if (cellType === "s" && vMatch) {
        cells.push(sharedStrings[Number(vMatch[1])] ?? "");
      } else if (cellType === "inlineStr" && tMatch) {
        cells.push(decodeXmlEntities(tMatch[1]));
      } else if (vMatch) {
        cells.push(decodeXmlEntities(vMatch[1]));
      } else {
        cells.push("");
      }
    }
    if (cells.some((c) => c.trim().length > 0)) rows.push(cells);
  }
  return rows;
}

/**
 * Extracts embedded text strings from PDF content streams (handles uncompressed and FlateDecode streams).
 */
function extractTextFromPdfBuffer(buffer: Buffer): string {
  const rawLatin = buffer.toString("latin1");
  const chunks: string[] = [];

  // Attempt to inflate FlateDecode streams for embedded PDF text
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  let streamCount = 0;
  while ((match = streamRegex.exec(rawLatin)) !== null && streamCount < 40) {
    streamCount++;
    const streamBytes = Buffer.from(match[1], "latin1");
    let decoded = match[1];
    try {
      decoded = zlib.inflateSync(streamBytes).toString("latin1");
    } catch {
      // Stream may not be zlib-compressed
    }
    const literalStrings = decoded.match(/\((?:\\.|[^\\()])*\)/g) || [];
    for (const s of literalStrings) {
      const clean = s
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, " ")
        .replace(/\\\(/g, "(")
        .replace(/\\\)/g, ")")
        .replace(/\\\\/g, "\\");
      if (clean.trim().length > 0) chunks.push(clean);
    }
  }

  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Optional Vision/AI OCR call if an OpenAI or Gemini API key is configured in environment.
 */
async function tryExternalVisionOcr(buffer: Buffer, mimeType: string): Promise<string | null> {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (geminiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: "Extract exact raw invoice text (invoice number, date, supplier/customer name, GSTIN, place of supply, subtotal, CGST, SGST, IGST, cess, total) accurately. Do not invent values.",
                  },
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: buffer.toString("base64"),
                    },
                  },
                ],
              },
            ],
          }),
        }
      );
      if (res.ok) {
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (typeof text === "string" && text.trim()) return text.trim();
      }
    } catch {
      // Gracefully fall back to manual review mode
    }
  }
  return null;
}

export async function extractInvoiceDocument(
  buffer: Buffer,
  fileExtension: string,
  mimeType: string,
  fileName: string
): Promise<InvoiceExtractionResult> {
  const ext = fileExtension.toLowerCase();

  if (ext === ".csv") {
    const rows = parseCsvLines(buffer.toString("utf8"));
    return extractFromRows(rows, fileName, "CSV_PARSER");
  }

  if (ext === ".xlsx") {
    try {
      const rows = extractRowsFromXlsx(buffer);
      return extractFromRows(rows, fileName, "SPREADSHEET_PARSER");
    } catch {
      return {
        extractionMethod: "SPREADSHEET_PARSER",
        extractionStatus: "NEEDS_REVIEW",
        confidenceScore: 0,
        rawText: "",
        subtotal: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        cessAmount: 0,
        totalAmount: 0,
        lineItems: [],
        warnings: ["Could not parse XLSX workbook structure. Please enter fields manually."],
      };
    }
  }

  if (ext === ".pdf") {
    const pdfText = extractTextFromPdfBuffer(buffer);
    if (pdfText.length >= 20) {
      const parsed = extractInvoiceFieldsFromText(pdfText, fileName);
      return {
        extractionMethod: "PDF_TEXT",
        extractionStatus: parsed.confidenceScore >= 0.65 && parsed.totalAmount > 0 ? "EXTRACTED" : "NEEDS_REVIEW",
        ...parsed,
      };
    }
    const aiText = await tryExternalVisionOcr(buffer, "application/pdf");
    if (aiText) {
      const parsed = extractInvoiceFieldsFromText(aiText, fileName);
      return {
        extractionMethod: "AI_VISION",
        extractionStatus: parsed.confidenceScore >= 0.65 ? "EXTRACTED" : "NEEDS_REVIEW",
        ...parsed,
      };
    }
    return {
      extractionMethod: "OCR_HEURISTIC",
      extractionStatus: "NEEDS_REVIEW",
      confidenceScore: 0.1,
      rawText: "",
      subtotal: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      cessAmount: 0,
      totalAmount: 0,
      lineItems: [],
      warnings: [
        "Scanned image-based PDF detected without embedded text layer. Configure GEMINI_API_KEY for automatic OCR or verify fields manually.",
      ],
    };
  }

  if (ext === ".jpg" || ext === ".jpeg" || ext === ".png") {
    const aiText = await tryExternalVisionOcr(buffer, mimeType);
    if (aiText) {
      const parsed = extractInvoiceFieldsFromText(aiText, fileName);
      return {
        extractionMethod: "AI_VISION",
        extractionStatus: parsed.confidenceScore >= 0.65 ? "EXTRACTED" : "NEEDS_REVIEW",
        ...parsed,
      };
    }
    const fallback = extractInvoiceFieldsFromText("", fileName);
    return {
      extractionMethod: "OCR_HEURISTIC",
      extractionStatus: "NEEDS_REVIEW",
      ...fallback,
      warnings: [
        "Image uploaded and checksum-verified. Configure GEMINI_API_KEY for automatic Vision OCR, or enter invoice details in the verification form before approving.",
        ...fallback.warnings,
      ],
    };
  }

  return {
    extractionMethod: "OCR_HEURISTIC",
    extractionStatus: "FAILED",
    confidenceScore: 0,
    rawText: "",
    subtotal: 0,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 0,
    cessAmount: 0,
    totalAmount: 0,
    lineItems: [],
    warnings: [`Unsupported extension ${ext}`],
  };
}
