/**
 * Pure TypeScript 1D (Code 128B) & 2D (QR Code ISO/IEC 18004) SVG Generators.
 * Zero external dependencies — works completely offline in both browser and Node.
 */

// ============================================================================
// 1. CODE 128B LINEAR BARCODE GENERATOR
// ============================================================================

const CODE128_PATTERNS: string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

export interface BarcodeSvgResult {
  svg: string;
  width: number;
  height: number;
  version?: number;
  matrixSize?: number;
  modules?: number;
}

/**
 * Builds the shortest canonical public redirect URL for an ID card token.
 * Uses `NEXT_PUBLIC_SHORT_URL` when configured, otherwise `<origin>/i/<shareToken>`.
 */
export function buildShortIdCardUrl(origin: string, shareToken: string): string {
  const configuredShort = (process.env.NEXT_PUBLIC_SHORT_URL || "").trim().replace(/\/+$/, "");
  const base = configuredShort || (origin || "").replace(/\/+$/, "");
  return `${base}/i/${shareToken}`;
}

function isDigitChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function countLeadingDigits(str: string, start: number): number {
  let count = 0;
  while (start + count < str.length && isDigitChar(str[start + count])) {
    count++;
  }
  return count;
}

/**
 * Encodes an ASCII string (chars 32..126) into an optimal Code 128 (auto-switching
 * between Code 128B and double-density numeric Code 128C) barcode SVG.
 */
export function generateCode128Svg(
  text: string,
  options: {
    barWidth?: number;
    height?: number;
    quietZone?: number;
    showText?: boolean;
    physicalWidthMm?: number;
    physicalHeightMm?: number;
  } = {}
): BarcodeSvgResult {
  const barWidth = options.barWidth ?? 2;
  const barHeight = options.height ?? 64;
  const quietZone = options.quietZone ?? 16;
  const showText = options.showText ?? true;

  // Sanitize to printable ASCII 32..126
  const cleanText = (text || "").replace(/[^\x20-\x7e]/g, "") || "ID";
  const CODE_C = 99;
  const CODE_B = 100;
  const START_B = 104;
  const START_C = 105;
  const STOP = 106;

  const codes: number[] = [];
  let idx = 0;
  const initialDigits = countLeadingDigits(cleanText, 0);
  let mode: "B" | "C" =
    initialDigits >= 4 || (initialDigits === cleanText.length && initialDigits >= 2 && initialDigits % 2 === 0)
      ? "C"
      : "B";
  codes.push(mode === "C" ? START_C : START_B);

  while (idx < cleanText.length) {
    if (mode === "C") {
      const digitsAhead = countLeadingDigits(cleanText, idx);
      if (digitsAhead >= 2) {
        codes.push(parseInt(cleanText.slice(idx, idx + 2), 10));
        idx += 2;
      } else {
        mode = "B";
        codes.push(CODE_B);
      }
    } else {
      const digitsAhead = countLeadingDigits(cleanText, idx);
      // Switch to Code 128C when at least 4 consecutive digits remain
      if (digitsAhead >= 4) {
        if (digitsAhead % 2 === 1) {
          codes.push(cleanText.charCodeAt(idx) - 32);
          idx += 1;
        }
        mode = "C";
        codes.push(CODE_C);
      } else {
        codes.push(cleanText.charCodeAt(idx) - 32);
        idx += 1;
      }
    }
  }

  let checksum = codes[0];
  for (let i = 1; i < codes.length; i++) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  const rects: string[] = [];
  let x = quietZone;
  let totalModules = 0;

  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    for (let j = 0; j < pattern.length; j++) {
      const mod = parseInt(pattern[j], 10);
      totalModules += mod;
      const w = mod * barWidth;
      if (j % 2 === 0) {
        rects.push(`<rect x="${x}" y="6" width="${w}" height="${barHeight}" fill="#0f172a"/>`);
      }
      x += w;
    }
  }

  const totalWidth = x + quietZone;
  const textHeight = showText ? 20 : 6;
  const totalHeight = 6 + barHeight + textHeight;
  const escapedLabel = cleanText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const widthAttr = options.physicalWidthMm ? `${options.physicalWidthMm}mm` : `${totalWidth}`;
  const heightAttr = options.physicalHeightMm
    ? `${options.physicalHeightMm}mm`
    : options.physicalWidthMm
    ? `${((options.physicalWidthMm * totalHeight) / totalWidth).toFixed(2)}mm`
    : `${totalHeight}`;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" width="${widthAttr}" height="${heightAttr}" shape-rendering="crispEdges">`,
    `<rect width="${totalWidth}" height="${totalHeight}" fill="#ffffff"/>`,
    ...rects,
    showText
      ? `<text x="${totalWidth / 2}" y="${6 + barHeight + 14}" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" fill="#0f172a">${escapedLabel}</text>`
      : "",
    `</svg>`,
  ].join("");

  return { svg, width: totalWidth, height: totalHeight, modules: totalModules };
}

// ============================================================================
// 2. QR CODE (ISO/IEC 18004, BYTE MODE, ECC LEVEL M, VERSIONS 1..10)
// ============================================================================

// Version capacities for ECC Level M (bytes in Byte mode, data codewords, ecc per block, blocks)
interface QrVersionSpec {
  version: number;
  size: number;
  totalDataBytes: number;
  eccBytesPerBlock: number;
  blocksG1: number;
  dataBytesG1: number;
  blocksG2: number;
  dataBytesG2: number;
  alignCoords: number[];
}

export type QrEccLevel = "L" | "M";

const QR_VERSIONS_L: QrVersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 19, eccBytesPerBlock: 7, blocksG1: 1, dataBytesG1: 19, blocksG2: 0, dataBytesG2: 0, alignCoords: [] },
  { version: 2, size: 25, totalDataBytes: 34, eccBytesPerBlock: 10, blocksG1: 1, dataBytesG1: 34, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, eccBytesPerBlock: 15, blocksG1: 1, dataBytesG1: 55, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, eccBytesPerBlock: 20, blocksG1: 1, dataBytesG1: 80, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, eccBytesPerBlock: 26, blocksG1: 1, dataBytesG1: 108, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 136, eccBytesPerBlock: 18, blocksG1: 2, dataBytesG1: 68, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 156, eccBytesPerBlock: 20, blocksG1: 2, dataBytesG1: 78, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 22, 38] },
  { version: 8, size: 49, totalDataBytes: 194, eccBytesPerBlock: 24, blocksG1: 2, dataBytesG1: 97, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 24, 42] },
  { version: 9, size: 53, totalDataBytes: 232, eccBytesPerBlock: 30, blocksG1: 2, dataBytesG1: 116, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 26, 46] },
  { version: 10, size: 57, totalDataBytes: 274, eccBytesPerBlock: 18, blocksG1: 2, dataBytesG1: 68, blocksG2: 2, dataBytesG2: 69, alignCoords: [6, 28, 50] },
];

const QR_VERSIONS_M: QrVersionSpec[] = [
  { version: 1, size: 21, totalDataBytes: 16, eccBytesPerBlock: 10, blocksG1: 1, dataBytesG1: 16, blocksG2: 0, dataBytesG2: 0, alignCoords: [] },
  { version: 2, size: 25, totalDataBytes: 28, eccBytesPerBlock: 16, blocksG1: 1, dataBytesG1: 28, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 44, eccBytesPerBlock: 26, blocksG1: 1, dataBytesG1: 44, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 64, eccBytesPerBlock: 18, blocksG1: 2, dataBytesG1: 32, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 86, eccBytesPerBlock: 24, blocksG1: 2, dataBytesG1: 43, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 30] },
  { version: 6, size: 41, totalDataBytes: 108, eccBytesPerBlock: 16, blocksG1: 4, dataBytesG1: 27, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 34] },
  { version: 7, size: 45, totalDataBytes: 124, eccBytesPerBlock: 18, blocksG1: 4, dataBytesG1: 31, blocksG2: 0, dataBytesG2: 0, alignCoords: [6, 22, 38] },
  { version: 8, size: 49, totalDataBytes: 154, eccBytesPerBlock: 22, blocksG1: 2, dataBytesG1: 38, blocksG2: 2, dataBytesG2: 39, alignCoords: [6, 24, 42] },
  { version: 9, size: 53, totalDataBytes: 182, eccBytesPerBlock: 22, blocksG1: 3, dataBytesG1: 36, blocksG2: 2, dataBytesG2: 37, alignCoords: [6, 26, 46] },
  { version: 10, size: 57, totalDataBytes: 216, eccBytesPerBlock: 26, blocksG1: 4, dataBytesG1: 43, blocksG2: 1, dataBytesG2: 44, alignCoords: [6, 28, 50] },
];

// GF(256) log/antilog tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return Uint8Array.from(poly);
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    for (let j = 0; j < eccLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function encodeFormatInfo(maskPattern: number, eccLevel: QrEccLevel = "M"): number {
  // ECC Level L = 01, M = 00
  const eccBits = eccLevel === "L" ? 0b01 : 0b00;
  const data = (eccBits << 3) | (maskPattern & 0x07);
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) {
      rem ^= gen << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function encodeVersionInfo(version: number): number {
  let rem = version << 12;
  const gen = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) {
      rem ^= gen << (i - 12);
    }
  }
  return (version << 12) | rem;
}

const QR_ALPHANUMERIC_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

function isQrAlphanumeric(text: string): boolean {
  if (!text) return false;
  for (let i = 0; i < text.length; i++) {
    if (!QR_ALPHANUMERIC_CHARS.includes(text[i])) return false;
  }
  return true;
}

export function buildQrMatrixWithMeta(
  text: string,
  eccLevel: QrEccLevel = "M"
): { matrix: number[][]; version: number } {
  const useAlphanumeric = isQrAlphanumeric(text);
  const payloadBytes = new TextEncoder().encode(text);
  const versions = eccLevel === "L" ? QR_VERSIONS_L : QR_VERSIONS_M;

  // Pick smallest version (1..10) that fits Alphanumeric or Byte mode
  let spec: QrVersionSpec | undefined;
  for (const candidate of versions) {
    let neededBits: number;
    if (useAlphanumeric) {
      const lenBits = candidate.version >= 10 ? 11 : 9;
      const pairBits = Math.floor(text.length / 2) * 11 + (text.length % 2 === 1 ? 6 : 0);
      neededBits = 4 + lenBits + pairBits;
    } else {
      const lenBits = candidate.version >= 10 ? 16 : 8;
      neededBits = 4 + lenBits + payloadBytes.length * 8;
    }
    if (Math.ceil(neededBits / 8) <= candidate.totalDataBytes) {
      spec = candidate;
      break;
    }
  }
  if (!spec) {
    throw new Error("URL too long for QR Code generator");
  }

  // 1. Build bit stream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  if (useAlphanumeric) {
    pushBits(0b0010, 4); // Alphanumeric mode
    pushBits(text.length, spec.version >= 10 ? 11 : 9);
    for (let i = 0; i + 1 < text.length; i += 2) {
      const c1 = QR_ALPHANUMERIC_CHARS.indexOf(text[i]);
      const c2 = QR_ALPHANUMERIC_CHARS.indexOf(text[i + 1]);
      pushBits(c1 * 45 + c2, 11);
    }
    if (text.length % 2 === 1) {
      pushBits(QR_ALPHANUMERIC_CHARS.indexOf(text[text.length - 1]), 6);
    }
  } else {
    pushBits(0b0100, 4); // Byte mode
    pushBits(payloadBytes.length, spec.version >= 10 ? 16 : 8);
    for (const b of payloadBytes) {
      pushBits(b, 8);
    }
  }

  const maxDataBits = spec.totalDataBytes * 8;
  const terminatorLen = Math.min(4, maxDataBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    dataCodewords.push(byte);
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCodewords.length < spec.totalDataBytes) {
    dataCodewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  // 2. Split into blocks & compute Reed-Solomon ECC
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.blocksG1; i++) {
    const blk = Uint8Array.from(dataCodewords.slice(offset, offset + spec.dataBytesG1));
    offset += spec.dataBytesG1;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, spec.eccBytesPerBlock));
  }
  for (let i = 0; i < spec.blocksG2; i++) {
    const blk = Uint8Array.from(dataCodewords.slice(offset, offset + spec.dataBytesG2));
    offset += spec.dataBytesG2;
    dataBlocks.push(blk);
    eccBlocks.push(rsComputeEcc(blk, spec.eccBytesPerBlock));
  }

  // 3. Interleave data and ECC codewords
  const finalCodewords: number[] = [];
  const maxDataBlockLen = Math.max(spec.dataBytesG1, spec.dataBytesG2);
  for (let i = 0; i < maxDataBlockLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.eccBytesPerBlock; i++) {
    for (const ecc of eccBlocks) {
      if (i < ecc.length) finalCodewords.push(ecc[i]);
    }
  }

  const finalBits: number[] = [];
  for (const cw of finalCodewords) {
    for (let i = 7; i >= 0; i--) finalBits.push((cw >> i) & 1);
  }

  // 4. Construct module grid & reserve function patterns
  const size = spec.size;
  const grid: number[][] = Array.from({ length: size }, () => Array(size).fill(-1));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunctionModule = (r: number, c: number, val: number) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val;
      reserved[r][c] = true;
    }
  };

  const drawFinder = (topR: number, leftC: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = topR + r;
        const cc = leftC + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setFunctionModule(rr, cc, inOuter && (onBorder || inInner) ? 1 : 0);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    setFunctionModule(6, i, bit);
    setFunctionModule(i, 6, bit);
  }

  // Alignment patterns
  for (const r of spec.alignCoords) {
    for (const c of spec.alignCoords) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFunctionModule(r + dr, c + dc, onEdge ? 1 : 0);
        }
      }
    }
  }

  // Dark module
  setFunctionModule(4 * spec.version + 9, 8, 1);

  // Reserve format info areas
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Version info for >= 7
  if (spec.version >= 7) {
    const verInfo = encodeVersionInfo(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = (verInfo >> i) & 1;
      const r = Math.floor(i / 3);
      const c = (i % 3) + size - 11;
      setFunctionModule(r, c, bit);
      setFunctionModule(c, r, bit);
    }
  }

  // 5. Place data bits in zig-zag order
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const cc = col - dc;
        if (!reserved[row][cc]) {
          grid[row][cc] = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // 6. Try all 8 mask patterns and pick the one with lowest penalty score
  const maskFns: Array<(r: number, c: number) => boolean> = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid: number[][] = grid;

  for (let m = 0; m < 8; m++) {
    const testGrid = grid.map((row, r) =>
      row.map((val, c) => (reserved[r][c] ? val : maskFns[m](r, c) ? val ^ 1 : val))
    );

    const fmt = encodeFormatInfo(m, eccLevel);
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >> i) & 1;
      // Horizontal
      if (i < 6) testGrid[8][i] = bit;
      else if (i < 8) testGrid[8][i + 1] = bit;
      else testGrid[8][size - 15 + i] = bit;
      // Vertical
      if (i < 8) testGrid[size - 1 - i][8] = bit;
      else if (i < 9) testGrid[15 - i][8] = bit;
      else testGrid[14 - i][8] = bit;
    }

    const score = evaluateQrPenalty(testGrid);
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestGrid = testGrid;
    }
  }

  void bestMask;
  return { matrix: bestGrid, version: spec.version };
}

export function buildQrMatrix(text: string, eccLevel: QrEccLevel = "M"): number[][] {
  return buildQrMatrixWithMeta(text, eccLevel).matrix;
}

function evaluateQrPenalty(grid: number[][]): number {
  const n = grid.length;
  let penalty = 0;

  // Rule 1: Runs of >= 5 same-color modules
  for (let r = 0; r < n; r++) {
    let runColor = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  for (let c = 0; c < n; c++) {
    let runColor = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: Dark ratio balance
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 1) darkCount++;
    }
  }
  const percent = (darkCount * 100) / (n * n);
  penalty += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return penalty;
}

export function generateQrSvg(
  text: string,
  options: {
    pixelSize?: number;
    margin?: number;
    eccLevel?: QrEccLevel;
    physicalSizeMm?: number;
  } = {}
): BarcodeSvgResult {
  const pixelSize = options.pixelSize ?? 6;
  const margin = options.margin ?? 4;
  const eccLevel = options.eccLevel ?? "M";
  const { matrix, version } = buildQrMatrixWithMeta(text, eccLevel);
  const size = matrix.length;
  const totalDim = (size + margin * 2) * pixelSize;

  // Merge horizontally contiguous dark modules into single rects for lighter, cleaner SVGs
  const rects: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (matrix[r][c] === 1) {
        const startC = c;
        while (c < size && matrix[r][c] === 1) c++;
        rects.push(
          `<rect x="${(startC + margin) * pixelSize}" y="${(r + margin) * pixelSize}" width="${(c - startC) * pixelSize}" height="${pixelSize}" fill="#0f172a"/>`
        );
      } else {
        c++;
      }
    }
  }

  const dimAttr = options.physicalSizeMm ? `${options.physicalSizeMm}mm` : `${totalDim}`;

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalDim} ${totalDim}" width="${dimAttr}" height="${dimAttr}" shape-rendering="crispEdges">`,
    `<rect width="${totalDim}" height="${totalDim}" fill="#ffffff"/>`,
    ...rects,
    `</svg>`,
  ].join("");

  return { svg, width: totalDim, height: totalDim, version, matrixSize: size };
}
