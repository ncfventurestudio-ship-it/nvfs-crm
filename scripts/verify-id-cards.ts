import fs from "fs/promises";
import path from "path";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  ID_CARD_STORAGE_ROOT,
  resolveSafeIdCardPath,
  validateIdCardUpload,
} from "@/lib/id-card-storage";
import { generateCode128Svg, generateQrSvg } from "@/lib/barcode-generator";
import { GET as publicRedirectGet } from "@/app/id/[token]/route";
import { GET as publicFileGet } from "@/app/api/id-cards/public/[token]/route";

async function runTests() {
  console.log("================================================================================");
  console.log("   ID CARD DRIVE, ALL-IMAGE VALIDATION, BARCODE & REDIRECT VERIFICATION SUITE   ");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, name: string, details = "") {
    if (condition) {
      console.log(` ✅ [PASS] ${name}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${name}${details ? `: ${details}` : ""}`);
      failed++;
    }
  }

  // 1. Validate ALL image formats + PDF
  const formatSamples: Array<{ name: string; mime: string; buf: Buffer; expectedKind: "IMAGE" | "PDF" }> = [
    { name: "card.jpg", mime: "image/jpeg", buf: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), expectedKind: "IMAGE" },
    { name: "card.jpeg", mime: "image/jpeg", buf: Buffer.from([0xff, 0xd8, 0xff, 0xe1]), expectedKind: "IMAGE" },
    { name: "card.png", mime: "image/png", buf: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), expectedKind: "IMAGE" },
    { name: "card.webp", mime: "image/webp", buf: Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 "), expectedKind: "IMAGE" },
    { name: "card.gif", mime: "image/gif", buf: Buffer.from("GIF89a\x01\x00\x01\x00"), expectedKind: "IMAGE" },
    { name: "card.bmp", mime: "image/bmp", buf: Buffer.from([0x42, 0x4d, 0x46, 0x00, 0x00, 0x00]), expectedKind: "IMAGE" },
    { name: "card.tiff", mime: "image/tiff", buf: Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00]), expectedKind: "IMAGE" },
    { name: "card.avif", mime: "image/avif", buf: Buffer.from("\x00\x00\x00\x18ftypavif\x00\x00\x00\x00avif"), expectedKind: "IMAGE" },
    { name: "card.heic", mime: "image/heic", buf: Buffer.from("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heic"), expectedKind: "IMAGE" },
    { name: "card.ico", mime: "image/x-icon", buf: Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]), expectedKind: "IMAGE" },
    { name: "card.jxl", mime: "image/jxl", buf: Buffer.from([0xff, 0x0a, 0x00, 0x00]), expectedKind: "IMAGE" },
    { name: "card.jp2", mime: "image/jp2", buf: Buffer.from([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]), expectedKind: "IMAGE" },
    { name: "card.psd", mime: "image/vnd.adobe.photoshop", buf: Buffer.from("8BPS\x00\x01\x00\x00"), expectedKind: "IMAGE" },
    { name: "card.tga", mime: "image/x-tga", buf: Buffer.from([0x00, 0x00, 0x02, 0x00]), expectedKind: "IMAGE" },
    { name: "card.dng", mime: "image/x-adobe-dng", buf: Buffer.from([0x49, 0x49, 0x2a, 0x00]), expectedKind: "IMAGE" },
    { name: "card.pdf", mime: "application/pdf", buf: Buffer.from("%PDF-1.7\n1 0 obj"), expectedKind: "PDF" },
  ];

  let allFormatsOk = true;
  for (const s of formatSamples) {
    const res = validateIdCardUpload(s.name, s.mime, s.buf);
    if (!res.ok || res.kind !== s.expectedKind) {
      allFormatsOk = false;
      console.error(`Format failed for ${s.name}:`, res);
    }
  }
  assert(allFormatsOk, `Test 1: Accepts all ${formatSamples.length} image formats (JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, ICO, JXL, JP2, PSD, TGA, DNG) and PDF`);

  // 2. SVG sanitization & blocking dangerous/spoofed files
  const dirtySvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10"/></svg>');
  const svgRes = validateIdCardUpload("badge.svg", "image/svg+xml", dirtySvg);
  const svgClean = svgRes.ok && !svgRes.processedBuffer.toString("utf8").includes("<script") && !svgRes.processedBuffer.toString("utf8").includes("onload");
  const htmlBlocked = !validateIdCardUpload("evil.html", "text/html", Buffer.from("<html><script>alert(1)</script></html>")).ok;
  const exeBlocked = !validateIdCardUpload("evil.exe", "application/octet-stream", Buffer.from("MZ...")).ok;
  const spoofedPngBlocked = !validateIdCardUpload("fake.png", "image/png", Buffer.from("<html>not a png</html>")).ok;
  assert(
    svgClean && htmlBlocked && exeBlocked && spoofedPngBlocked,
    "Test 2: Sanitizes SVG scripts/events and blocks HTML, EXE, and spoofed image signatures"
  );

  // 3. Canonical path containment
  const orgId = "org_nfvs_studio";
  const goodPath = resolveSafeIdCardPath(`storage/id-cards/${orgId}/123_card.png`, orgId);
  const traversalBlocked = resolveSafeIdCardPath(`storage/id-cards/${orgId}/../../.env`, orgId) === null;
  const crossOrgBlocked = resolveSafeIdCardPath(`storage/id-cards/org_other/123_card.png`, orgId) === null;
  const nullByteBlocked = resolveSafeIdCardPath(`storage/id-cards/${orgId}/card.png\0.jpg`, orgId) === null;
  assert(
    Boolean(goodPath && goodPath.startsWith(ID_CARD_STORAGE_ROOT)) && traversalBlocked && crossOrgBlocked && nullByteBlocked,
    "Test 3: Path containment locks ID card files inside storage/id-cards/<orgId>"
  );

  // 4. Barcode & QR SVG generators
  const testUrl = "https://ncfvs.in/id/AbCdEfGhIj12";
  const qr = generateQrSvg(testUrl);
  const c128 = generateCode128Svg(testUrl);
  assert(
    qr.svg.startsWith("<svg") && qr.svg.includes("</svg>") && qr.width > 100 &&
    c128.svg.startsWith("<svg") && c128.svg.includes("</svg>") && c128.svg.includes(testUrl),
    "Test 4: Pure-TS QR Code and Code-128 Barcode SVG generators render valid output"
  );

  // 5. Public Barcode Scan Redirect & Original File Serving (mocked DB + temp file on disk)
  const tempDir = path.join(ID_CARD_STORAGE_ROOT, orgId);
  await fs.mkdir(tempDir, { recursive: true });
  const tempFileName = `verify_${Date.now()}.png`;
  const tempDiskPath = path.join(tempDir, tempFileName);
  const samplePngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x11, 0x22, 0x33]);
  await fs.writeFile(tempDiskPath, samplePngBytes);

  const origFindUnique = db.idCardFile.findUnique;
  const origUpdate = db.idCardFile.update;
  let mockEnabled = true;

  (db.idCardFile as any).findUnique = async ({ where }: any) => {
    if (where?.shareToken === "tok_valid_test_12") {
      return {
        id: "idcard_test_1",
        organizationId: orgId,
        shareToken: "tok_valid_test_12",
        title: "Test ID Card",
        fileName: "employee_id.png",
        storagePath: `storage/id-cards/${orgId}/${tempFileName}`,
        fileData: samplePngBytes.toString("base64"),
        mimeType: "image/png",
        fileExtension: ".png",
        fileKind: "IMAGE",
        fileSize: samplePngBytes.length,
        isPublicLinkEnabled: mockEnabled,
      };
    }
    return null;
  };
  (db.idCardFile as any).update = async () => ({});

  try {
    const scanReq = new NextRequest("http://0.0.0.0:3000/id/tok_valid_test_12", {
      headers: {
        host: "ncfvs.in",
        "x-forwarded-host": "ncfvs.in",
        "x-forwarded-proto": "https",
      },
    });
    const scanRes = await publicRedirectGet(scanReq, {
      params: Promise.resolve({ token: "tok_valid_test_12" }),
    });
    const redirectLocation = scanRes.headers.get("location") || "";
    assert(
      scanRes.status === 302 && redirectLocation === "https://ncfvs.in/api/id-cards/public/tok_valid_test_12",
      "Test 5: Scanning /id/<token> behind 0.0.0.0:3000 proxy returns 302 redirect to https://ncfvs.in/api/id-cards/public/<token>",
      `status=${scanRes.status}, location=${redirectLocation}`
    );

    const fileReq = new NextRequest("https://ncfvs.in/api/id-cards/public/tok_valid_test_12");
    const fileRes = await publicFileGet(fileReq, {
      params: Promise.resolve({ token: "tok_valid_test_12" }),
    });
    const returnedBuf = Buffer.from(await fileRes.arrayBuffer());
    assert(
      fileRes.status === 200 &&
        fileRes.headers.get("content-type") === "image/png" &&
        (fileRes.headers.get("content-disposition") || "").startsWith("inline;") &&
        returnedBuf.equals(samplePngBytes),
      "Test 6: Redirect target serves exact original image bytes inline with matching Content-Type"
    );

    mockEnabled = false;
    const pausedRes = await publicRedirectGet(scanReq, {
      params: Promise.resolve({ token: "tok_valid_test_12" }),
    });
    const missingRes = await publicRedirectGet(new NextRequest("https://ncfvs.in/id/unknown_tok_99"), {
      params: Promise.resolve({ token: "unknown_tok_99" }),
    });
    assert(
      pausedRes.status === 410 && missingRes.status === 404,
      "Test 7: Paused barcode link returns 410 Gone and unknown token returns 404"
    );

    // 6. Simulate container redeploy wiping disk cache -> public route must still serve from DB fileData and rehydrate disk
    mockEnabled = true;
    await fs.unlink(tempDiskPath).catch(() => {});
    const afterWipeRes = await publicFileGet(fileReq, {
      params: Promise.resolve({ token: "tok_valid_test_12" }),
    });
    const afterWipeBuf = Buffer.from(await afterWipeRes.arrayBuffer());
    const rehydratedOnDisk = await fs.readFile(tempDiskPath).catch(() => null);
    assert(
      afterWipeRes.status === 200 &&
        afterWipeBuf.equals(samplePngBytes) &&
        Boolean(rehydratedOnDisk && rehydratedOnDisk.equals(samplePngBytes)),
      "Test 8: Serves exact original image from persistent DB fileData even after container disk wipe"
    );
  } finally {
    (db.idCardFile as any).findUnique = origFindUnique;
    (db.idCardFile as any).update = origUpdate;
    await fs.unlink(tempDiskPath).catch(() => {});
  }

  console.log("\n================================================================================");
  console.log(`ID CARD DRIVE VERIFICATION SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");
  if (failed > 0) process.exit(1);
}

export default runTests;

if (require.main === module) {
  runTests().catch((err) => {
    console.error("FATAL TEST ERROR:", err);
    process.exit(1);
  });
}
