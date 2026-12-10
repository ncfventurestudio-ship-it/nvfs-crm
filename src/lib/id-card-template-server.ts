import fs from "fs/promises";
import path from "path";
import { sanitizeSegment } from "@/lib/file-security";
import { ID_CARD_STORAGE_ROOT, validateIdCardUpload } from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { AuditService } from "@/services/audit.service";
import {
  buildEmployeeIdCardSvg,
  EmployeeIdCardTemplateData,
} from "@/lib/id-card-template";

const assetCache = new Map<string, string>();

async function loadPublicAssetDataUrl(
  fileName: string,
  mimeType: string
): Promise<string | undefined> {
  if (assetCache.has(fileName)) return assetCache.get(fileName);

  try {
    const filePath = path.resolve(process.cwd(), "public", "logos", fileName);
    const bytes = await fs.readFile(filePath);
    const dataUrl = `data:${mimeType};base64,${bytes.toString("base64")}`;
    assetCache.set(fileName, dataUrl);
    return dataUrl;
  } catch {
    return undefined;
  }
}

async function loadTemplateAssets(companyCode?: string, companyName?: string) {
  const isNaree =
    (companyCode || "").toUpperCase() === "NAREE" ||
    ((companyName || "").toLowerCase().includes("naree foundation") &&
      !(companyName || "").toLowerCase().includes("venture"));

  const logoFile = isNaree ? "naree-logo.jpg" : "nfvs-logo.jpg";
  const [logoDataUrl, stampDataUrl, signatureDataUrl] = await Promise.all([
    loadPublicAssetDataUrl(logoFile, "image/jpeg"),
    isNaree ? Promise.resolve(undefined) : loadPublicAssetDataUrl("nfvs-stamp.png", "image/png"),
    loadPublicAssetDataUrl("ceo-signature.png", "image/png"),
  ]);
  return { logoDataUrl, stampDataUrl, signatureDataUrl };
}

export async function generateAndStoreEmployeeIdCard(params: {
  organizationId: string;
  actor: { id: string; name: string };
  employee: {
    id: string;
    employeeNumber: string;
    firstName: string;
    lastName: string;
    designation: string;
    departmentName?: string | null;
  };
  templateData: EmployeeIdCardTemplateData;
  clientPngBase64?: string | null;
}) {
  const { organizationId, actor, employee, templateData, clientPngBase64 } = params;

  const fullName = `${employee.firstName} ${employee.lastName}`.trim();
  const safeSlug = sanitizeSegment(`${employee.employeeNumber}_${fullName}`).slice(0, 60) || "employee_id";

  let rawBuffer: Buffer;
  let originalFileName: string;
  let mimeType: string;

  const cleanedPngBase64 = clientPngBase64
    ? clientPngBase64.replace(/^data:image\/png;base64,/i, "").trim()
    : "";

  if (cleanedPngBase64) {
    rawBuffer = Buffer.from(cleanedPngBase64, "base64");
    originalFileName = `${safeSlug}_id_card.png`;
    mimeType = "image/png";
  } else {
    const assets = await loadTemplateAssets(templateData.companyCode, templateData.companyName);
    const svg = buildEmployeeIdCardSvg(templateData, assets);
    rawBuffer = Buffer.from(svg, "utf8");
    originalFileName = `${safeSlug}_id_card.svg`;
    mimeType = "image/svg+xml";
  }

  let validation = validateIdCardUpload(originalFileName, mimeType, rawBuffer);
  if (!validation.ok && cleanedPngBase64) {
    // Fallback to clean server-side SVG if client PNG payload was malformed
    const assets = await loadTemplateAssets(templateData.companyCode, templateData.companyName);
    const svg = buildEmployeeIdCardSvg(templateData, assets);
    rawBuffer = Buffer.from(svg, "utf8");
    originalFileName = `${safeSlug}_id_card.svg`;
    mimeType = "image/svg+xml";
    validation = validateIdCardUpload(originalFileName, mimeType, rawBuffer);
  }

  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const safeOrgDir = sanitizeSegment(organizationId);
  const targetDir = path.resolve(ID_CARD_STORAGE_ROOT, safeOrgDir);
  if (!targetDir.startsWith(ID_CARD_STORAGE_ROOT + path.sep)) {
    throw new Error("Invalid ID card storage directory");
  }
  await fs.mkdir(targetDir, { recursive: true });

  const uniqueFileName = `${Date.now()}_${safeSlug}${validation.ext}`;
  const targetPath = path.resolve(targetDir, uniqueFileName);
  if (!targetPath.startsWith(targetDir + path.sep)) {
    throw new Error("Invalid ID card file target path");
  }

  try {
    await fs.writeFile(targetPath, validation.processedBuffer);
  } catch {
    // Best-effort disk cache; authoritative bytes are saved in DB fileData
  }

  const storagePath = `storage/id-cards/${safeOrgDir}/${uniqueFileName}`;
  const fileData = validation.processedBuffer.toString("base64");

  const created = await IdCardDriveService.createFile(organizationId, actor, {
    folderId: null,
    employeeId: employee.id,
    title: `${fullName} — ${employee.employeeNumber} ID Card`,
    holderName: fullName,
    cardNumber: employee.employeeNumber,
    department: templateData.department || employee.departmentName || null,
    notes: `Auto-generated during employee onboarding (${employee.designation})`,
    fileName: originalFileName,
    storagePath,
    fileData,
    mimeType: validation.safeMime,
    fileExtension: validation.ext,
    fileKind: validation.kind,
    fileSize: validation.processedBuffer.length,
  });

  await AuditService.logMutation({
    actorId: actor.id,
    organizationId,
    action: "ID_CARD_AUTO_GENERATED",
    entity: "IdCardFile",
    entityId: created.id,
    newValue: {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      title: created.title,
      shareToken: created.shareToken,
    },
  }).catch(() => {});

  return created;
}
