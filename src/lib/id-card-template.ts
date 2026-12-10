export interface EmployeeIdCardTemplateData {
  refNo?: string;
  salutation?: string;
  name: string;
  designation: string;
  dob: string;
  bloodGroup: string;
  empId: string;
  validUpto: string;
  corporateOfficeAddress: string;
  contactNo: string;
  department: string;
  companyName?: string;
  companyCode?: string;
}

export const DEFAULT_CORPORATE_OFFICE_ADDRESS =
  "Parijatak Buldg, Plot No.48, Sector 24, Nigdi, Pune, Maharashtra - 411044";

function escapeXml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapAddressLines(address: string, maxCharsPerLine = 42): string[] {
  const clean = (address || "").trim();
  if (!clean) return [""];
  if (clean.length <= maxCharsPerLine) return [clean];

  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
    } else if ((current + " " + word).length <= maxCharsPerLine) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 2) break;
    }
  }
  if (current && lines.length < 2) {
    lines.push(current);
  } else if (current && lines.length === 2) {
    // Append remaining text safely onto line 2 if slight overflow
    const idx = clean.indexOf(lines[1]);
    if (idx >= 0) {
      lines[1] = clean.slice(idx).slice(0, maxCharsPerLine + 8);
    }
  }
  return lines.slice(0, 2);
}

/**
 * Generates an exact vector SVG matching the uploaded NF Venture Studio
 * "EMPLOYEE DETAILS" ID card template & demo.
 * ViewBox: 794 x 1123 (A4 portrait ratio).
 */
export function buildEmployeeIdCardSvg(
  data: EmployeeIdCardTemplateData,
  options: {
    logoDataUrl?: string;
    stampDataUrl?: string;
    signatureDataUrl?: string;
  } = {}
): string {
  const isNaree =
    (data.companyCode || "").toUpperCase() === "NAREE" ||
    ((data.companyName || "").toLowerCase().includes("naree foundation") &&
      !(data.companyName || "").toLowerCase().includes("venture"));

  const orgSuperTitle = isNaree ? "Registered Non-Profit Foundation" : "Naree Foundation's";
  const orgMainTitle = isNaree ? "NAREE FOUNDATION" : "NF VENTURE STUDIO";
  const stampTopText = isNaree ? "Naree Foundation" : "NF Venture Studio";
  const signatoryOrg = isNaree ? "Naree Foundation" : "NF Venture Studio";

  const fullName = data.salutation
    ? `${data.salutation}${data.name}`.trim()
    : (data.name || "").trim();

  const addressLines = wrapAddressLines(
    data.corporateOfficeAddress || DEFAULT_CORPORATE_OFFICE_ADDRESS,
    40
  );
  const hasTwoLineAddress = addressLines.length > 1;
  const contactY = hasTwoLineAddress ? 706 : 684;
  const deptY = contactY + 42;

  const logoElement = options.logoDataUrl
    ? `<image href="${escapeXml(options.logoDataUrl)}" x="68" y="34" width="122" height="122" preserveAspectRatio="xMidYMid meet" />`
    : `<g transform="translate(72, 36)">
        <path d="M56 6 L108 24 L102 74 C98 100 76 116 56 124 C36 116 14 100 10 74 L4 24 Z" fill="#163e6c" stroke="#c89b3c" stroke-width="4.5"/>
        <path d="M56 15 L99 30 L94 72 C90 93 72 106 56 113 C40 106 22 93 18 72 L13 30 Z" fill="#ffffff" opacity="0.12"/>
        <text x="56" y="72" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="800" fill="#ffffff" letter-spacing="1">NFVS</text>
      </g>`;

  const watermarkElement = options.logoDataUrl
    ? `<image href="${escapeXml(options.logoDataUrl)}" x="165" y="260" width="464" height="510" opacity="0.075" preserveAspectRatio="xMidYMid meet" />`
    : `<g transform="translate(177, 290)" opacity="0.07">
        <path d="M220 12 L420 80 L398 280 C382 385 298 448 220 482 C142 448 58 385 42 280 L20 80 Z" fill="#163e6c" stroke="#c89b3c" stroke-width="14"/>
        <text x="220" y="280" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="112" font-weight="800" fill="#163e6c">NFVS</text>
      </g>`;

  const stampCenterEmblem = options.logoDataUrl
    ? `<image href="${escapeXml(options.logoDataUrl)}" x="242" y="886" width="60" height="60" opacity="0.55" preserveAspectRatio="xMidYMid meet" />`
    : `<path d="M272 890 L298 900 L294 925 C291 937 281 944 272 949 C263 944 253 937 250 925 L246 900 Z" fill="none" stroke="#28548f" stroke-width="2" opacity="0.7"/>`;

  const stampSection =
    !isNaree && options.stampDataUrl
      ? `<image href="${escapeXml(options.stampDataUrl)}" x="194" y="838" width="156" height="156" preserveAspectRatio="xMidYMid meet" />`
      : `<g>
    <circle cx="272" cy="916" r="76" fill="none" stroke="#28548f" stroke-width="3.2" />
    <circle cx="272" cy="916" r="44" fill="none" stroke="#28548f" stroke-width="1.5" />
    ${stampCenterEmblem}
    <text font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#28548f">
      <textPath href="#stampTopArc" startOffset="50%" text-anchor="middle">${escapeXml(stampTopText)}</textPath>
    </text>
    <text font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="600" fill="#28548f">
      <textPath href="#stampBottomArc" startOffset="50%" text-anchor="middle">Pune, Maharashtra</textPath>
    </text>
  </g>`;

  const signatureSection = options.signatureDataUrl
    ? `<image href="${escapeXml(options.signatureDataUrl)}" x="572" y="902" width="164" height="74" preserveAspectRatio="xMidYMid meet" />`
    : `<g transform="translate(592, 922)">
    <path d="M 18,40 C 12,18 32,-2 54,4 C 66,8 52,32 32,42 C 16,48 6,36 16,22 C 30,4 64,2 82,16 C 88,22 72,38 56,42 M 66,22 C 80,18 92,28 102,24" fill="none" stroke="#334155" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  </g>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 794 1123" width="794" height="1123">
  <defs>
    <linearGradient id="bannerBg" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#eef5fa" />
      <stop offset="100%" stop-color="#e3f0f8" />
    </linearGradient>
    <path id="stampTopArc" d="M 218,916 A 54,54 0 1,1 326,916" />
    <path id="stampBottomArc" d="M 212,922 A 60,60 0 0,0 332,922" />
  </defs>

  <!-- Crisp White Page Background -->
  <rect x="0" y="0" width="794" height="1123" fill="#ffffff" />

  <!-- Top Banner -->
  <rect x="0" y="0" width="794" height="176" fill="url(#bannerBg)" />

  <!-- Top-Right Geometric Decorative Ribbons -->
  <polygon points="622,0 794,0 794,112" fill="#9cd2e6" opacity="0.45" />
  <polygon points="670,0 794,0 794,76" fill="#49aed4" opacity="0.55" />
  <polygon points="738,0 794,0 794,126 706,62" fill="#2d95be" opacity="0.4" />
  <polygon points="646,16 794,122 794,158 614,34" fill="#bce3f1" opacity="0.55" />

  <!-- Bottom-Left Geometric Decorative Ribbons -->
  <polygon points="0,992 178,1123 0,1123" fill="#b7dfee" opacity="0.45" />
  <polygon points="0,1030 144,1123 0,1123" fill="#52b5db" opacity="0.55" />
  <polygon points="0,1065 92,1123 0,1123" fill="#2d95be" opacity="0.55" />

  <!-- Top Left Logo -->
  ${logoElement}

  <!-- Header Organization Text -->
  <text x="252" y="45" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="500" fill="#1e293b">${escapeXml(orgSuperTitle)}</text>
  <text x="252" y="88" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="800" fill="#143b68" letter-spacing="0.4">${escapeXml(orgMainTitle)}</text>
  <text x="252" y="114" font-family="Arial, Helvetica, sans-serif" font-size="14.5" font-weight="500" fill="#1e293b">Corporate Office: Parijatak, Sector no 24, Plot no 48, 1st</text>
  <text x="252" y="135" font-family="Arial, Helvetica, sans-serif" font-size="14.5" font-weight="500" fill="#1e293b">floor, Flat No. 101 Nr. Police Station, Nigdi - 411044</text>
  <text x="252" y="157" font-family="Arial, Helvetica, sans-serif" font-size="14.5" font-weight="500" fill="#1e293b">Contact: +91 83798 79846 / +91 9209112577</text>

  <!-- Ref No -->
  <text x="48" y="204" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0f172a">Ref. No.: ${escapeXml(data.refNo || "")}</text>

  <!-- Title -->
  <text x="397" y="286" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="25" font-weight="700" fill="#000000" letter-spacing="0.5">EMPLOYEE DETAILS</text>

  <!-- Background Watermark -->
  ${watermarkElement}

  <!-- Employee Details Table Rows (aligned colons matching template & demo) -->
  <g font-family="Arial, Helvetica, sans-serif" font-size="16.5" fill="#0f172a">
    <text x="100" y="438" font-weight="600">Name</text>
    <text x="328" y="438" font-weight="600">:</text>
    <text x="342" y="438" font-weight="500">${escapeXml(fullName || "—")}</text>

    <text x="100" y="476" font-weight="600">Designation</text>
    <text x="328" y="476" font-weight="600">:</text>
    <text x="342" y="476" font-weight="500">${escapeXml(data.designation || "—")}</text>

    <text x="100" y="514" font-weight="600">DOB</text>
    <text x="328" y="514" font-weight="600">:</text>
    <text x="342" y="514" font-weight="500">${escapeXml(data.dob || "—")}</text>

    <text x="100" y="552" font-weight="600">Blood Group</text>
    <text x="328" y="552" font-weight="600">:</text>
    <text x="342" y="552" font-weight="500">${escapeXml(data.bloodGroup || "—")}</text>

    <text x="100" y="590" font-weight="600">Emp Id</text>
    <text x="328" y="590" font-weight="600">:</text>
    <text x="342" y="590" font-weight="500">${escapeXml(data.empId || "—")}</text>

    <text x="100" y="628" font-weight="600">Valid Upto</text>
    <text x="328" y="628" font-weight="600">:</text>
    <text x="342" y="628" font-weight="500">${escapeXml(data.validUpto || "—")}</text>

    <text x="100" y="666" font-weight="600">Corporate Office Address</text>
    <text x="328" y="666" font-weight="600">:</text>
    <text x="342" y="666" font-weight="500">${escapeXml(addressLines[0] || "")}</text>
    ${
      hasTwoLineAddress
        ? `<text x="342" y="688" font-weight="500">${escapeXml(addressLines[1] || "")}</text>`
        : ""
    }

    <text x="100" y="${contactY}" font-weight="600">Contact No.</text>
    <text x="328" y="${contactY}" font-weight="600">:</text>
    <text x="342" y="${contactY}" font-weight="500">${escapeXml(data.contactNo || "—")}</text>

    <text x="100" y="${deptY}" font-weight="600">Department</text>
    <text x="328" y="${deptY}" font-weight="600">:</text>
    <text x="342" y="${deptY}" font-weight="500">${escapeXml(data.department || "NF Venture Studio")}</text>
  </g>

  <!-- Official Circular Company Stamp -->
  ${stampSection}

  <!-- Authorised Signatory Signature & Label -->
  ${signatureSection}
  <text x="654" y="998" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="500" fill="#0f172a">Authorised Signatory</text>
  <text x="654" y="1020" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="500" fill="#0f172a">CEO</text>
  <text x="654" y="1042" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="500" fill="#0f172a">${escapeXml(signatoryOrg)}</text>
</svg>`;
}
