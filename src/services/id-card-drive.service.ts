import { db } from "@/lib/db";
import { getActiveDatabaseEngine } from "@/lib/db-failover-state";
import { AuthenticatedUser } from "@/types";
import { generateShareToken } from "@/lib/id-card-storage";

let tablesEnsured = false;

function isMissingTableError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = e?.code || "";
  const msg = String(e?.message || "");
  return (
    code === "P2021" ||
    code === "P2022" ||
    msg.includes("does not exist") ||
    msg.includes("doesn't exist") ||
    msg.includes("Unknown column") ||
    msg.includes("1146") ||
    msg.includes("1054")
  );
}

export async function ensureIdCardDriveTables(): Promise<void> {
  if (tablesEnsured) return;

  if (getActiveDatabaseEngine() === "supabase") {
    await db.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "IdCardFolder" (
        "id" VARCHAR(191) NOT NULL,
        "organizationId" VARCHAR(191) NOT NULL,
        "name" TEXT NOT NULL,
        "parentId" VARCHAR(191) NULL,
        "color" VARCHAR(191) NULL DEFAULT '#2563eb',
        "createdById" VARCHAR(191) NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY ("id")
      );
    `);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFolder_organizationId_idx" ON "IdCardFolder" ("organizationId");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFolder_parentId_idx" ON "IdCardFolder" ("parentId");`);

    await db.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "IdCardFile" (
        "id" VARCHAR(191) NOT NULL,
        "organizationId" VARCHAR(191) NOT NULL,
        "folderId" VARCHAR(191) NULL,
        "employeeId" VARCHAR(191) NULL,
        "shareToken" VARCHAR(64) NOT NULL,
        "title" TEXT NOT NULL,
        "holderName" TEXT NULL,
        "cardNumber" VARCHAR(128) NULL,
        "department" TEXT NULL,
        "notes" TEXT NULL,
        "fileName" TEXT NOT NULL,
        "storagePath" TEXT NOT NULL,
        "fileData" TEXT NULL,
        "mimeType" VARCHAR(191) NOT NULL,
        "fileExtension" VARCHAR(32) NOT NULL,
        "fileKind" VARCHAR(16) NOT NULL,
        "fileSize" INTEGER NOT NULL DEFAULT 0,
        "isPublicLinkEnabled" BOOLEAN NOT NULL DEFAULT true,
        "scanCount" INTEGER NOT NULL DEFAULT 0,
        "lastScannedAt" TIMESTAMP(3) NULL,
        "isStarred" BOOLEAN NOT NULL DEFAULT false,
        "uploadedById" VARCHAR(191) NULL,
        "uploadedByName" TEXT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY ("id")
      );
    `);
    await db.$executeRawUnsafe(`ALTER TABLE "IdCardFile" ADD COLUMN IF NOT EXISTS "fileData" TEXT NULL;`).catch(() => {});
    await db.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "IdCardFile_shareToken_key" ON "IdCardFile" ("shareToken");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFile_organizationId_idx" ON "IdCardFile" ("organizationId");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFile_folderId_idx" ON "IdCardFile" ("folderId");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFile_employeeId_idx" ON "IdCardFile" ("employeeId");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFile_shareToken_idx" ON "IdCardFile" ("shareToken");`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "IdCardFile_organizationId_createdAt_idx" ON "IdCardFile" ("organizationId", "createdAt");`);

    tablesEnsured = true;
    return;
  }

  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`IdCardFolder\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`organizationId\` VARCHAR(191) NOT NULL,
      \`name\` LONGTEXT NOT NULL,
      \`parentId\` VARCHAR(191) NULL,
      \`color\` VARCHAR(191) NULL DEFAULT '#2563eb',
      \`createdById\` VARCHAR(191) NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (\`id\`),
      INDEX \`IdCardFolder_organizationId_idx\` (\`organizationId\`),
      INDEX \`IdCardFolder_parentId_idx\` (\`parentId\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`IdCardFile\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`organizationId\` VARCHAR(191) NOT NULL,
      \`folderId\` VARCHAR(191) NULL,
      \`employeeId\` VARCHAR(191) NULL,
      \`shareToken\` VARCHAR(64) NOT NULL,
      \`title\` LONGTEXT NOT NULL,
      \`holderName\` LONGTEXT NULL,
      \`cardNumber\` VARCHAR(128) NULL,
      \`department\` LONGTEXT NULL,
      \`notes\` LONGTEXT NULL,
      \`fileName\` LONGTEXT NOT NULL,
      \`storagePath\` LONGTEXT NOT NULL,
      \`fileData\` LONGTEXT NULL,
      \`mimeType\` VARCHAR(191) NOT NULL,
      \`fileExtension\` VARCHAR(32) NOT NULL,
      \`fileKind\` VARCHAR(16) NOT NULL,
      \`fileSize\` INTEGER NOT NULL DEFAULT 0,
      \`isPublicLinkEnabled\` BOOLEAN NOT NULL DEFAULT true,
      \`scanCount\` INTEGER NOT NULL DEFAULT 0,
      \`lastScannedAt\` DATETIME(3) NULL,
      \`isStarred\` BOOLEAN NOT NULL DEFAULT false,
      \`uploadedById\` VARCHAR(191) NULL,
      \`uploadedByName\` LONGTEXT NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (\`id\`),
      UNIQUE INDEX \`IdCardFile_shareToken_key\` (\`shareToken\`),
      INDEX \`IdCardFile_organizationId_idx\` (\`organizationId\`),
      INDEX \`IdCardFile_folderId_idx\` (\`folderId\`),
      INDEX \`IdCardFile_employeeId_idx\` (\`employeeId\`),
      INDEX \`IdCardFile_shareToken_idx\` (\`shareToken\`),
    INDEX \`IdCardFile_organizationId_createdAt_idx\` (\`organizationId\`, \`createdAt\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  await db.$executeRawUnsafe(`ALTER TABLE \`IdCardFile\` ADD COLUMN IF NOT EXISTS \`fileData\` LONGTEXT NULL;`).catch(() => {});

  tablesEnsured = true;
}

async function withAutoTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err: unknown) {
    if (isMissingTableError(err)) {
      await ensureIdCardDriveTables();
      return await fn();
    }
    throw err;
  }
}

export function canManageIdCardDrive(user: AuthenticatedUser): boolean {
  const mgmtRoles = new Set([
    "SUPER_ADMIN",
    "ADMIN",
    "CEO",
    "CHAIRPERSON",
    "HR",
    "COO",
    "CFO",
    "CTO",
    "CMO",
    "DEPARTMENT_HEAD",
    "MANAGER",
  ]);
  return mgmtRoles.has(user.roleCode) || user.roleLevel >= 30;
}

export function canModifyIdCardFile(user: AuthenticatedUser, uploadedById?: string | null): boolean {
  if (canManageIdCardDrive(user)) return true;
  return Boolean(uploadedById && uploadedById === user.id);
}

export interface ListDriveOptions {
  folderId?: string | null;
  search?: string;
  view?: "drive" | "all" | "starred" | "images" | "pdfs";
  sort?: "newest" | "oldest" | "name" | "scans" | "size";
}

const METADATA_SELECT = {
  id: true,
  organizationId: true,
  folderId: true,
  employeeId: true,
  shareToken: true,
  title: true,
  holderName: true,
  cardNumber: true,
  department: true,
  notes: true,
  fileName: true,
  storagePath: true,
  mimeType: true,
  fileExtension: true,
  fileKind: true,
  fileSize: true,
  isPublicLinkEnabled: true,
  scanCount: true,
  lastScannedAt: true,
  isStarred: true,
  uploadedById: true,
  uploadedByName: true,
  createdAt: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      designation: true,
    },
  },
  folder: {
    select: { id: true, name: true, color: true },
  },
} as const;

async function generateUniqueShareToken(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateShareToken(6);
    const existing = await db.idCardFile.findUnique({
      where: { shareToken: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  // Fallback to 8 characters if 6-char space ever hits repeated collisions
  return generateShareToken(8);
}

export class IdCardDriveService {
  static async listDrive(organizationId: string, options: ListDriveOptions = {}) {
    return withAutoTables(async () => {
      const view = options.view || "drive";
      const search = (options.search || "").trim().toLowerCase();
      const folderId = options.folderId || null;

      const allFolders = await db.idCardFolder.findMany({
        where: { organizationId },
        orderBy: [{ name: "asc" }],
        include: {
          _count: { select: { files: true, children: true } },
        },
      });

      const allFiles = await db.idCardFile.findMany({
        where: { organizationId },
        select: METADATA_SELECT,
        orderBy: { createdAt: "desc" },
      });

      // Compute drive-wide stats
      const stats = {
        totalFiles: allFiles.length,
        totalImages: allFiles.filter((f) => f.fileKind === "IMAGE").length,
        totalPdfs: allFiles.filter((f) => f.fileKind === "PDF").length,
        totalFolders: allFolders.length,
        totalBytes: allFiles.reduce((acc, f) => acc + (f.fileSize || 0), 0),
        totalScans: allFiles.reduce((acc, f) => acc + (f.scanCount || 0), 0),
        activeLinks: allFiles.filter((f) => f.isPublicLinkEnabled).length,
      };

      // Build folder breadcrumbs if inside a folder
      const folderMap = new Map(allFolders.map((f) => [f.id, f]));
      const breadcrumbs: Array<{ id: string; name: string }> = [];
      let cursor = folderId;
      const visited = new Set<string>();
      while (cursor && folderMap.has(cursor) && !visited.has(cursor)) {
        visited.add(cursor);
        const f = folderMap.get(cursor)!;
        breadcrumbs.unshift({ id: f.id, name: f.name });
        cursor = f.parentId;
      }

      // Filter folders for current view
      const visibleFolders =
        view === "drive" && !search
          ? allFolders.filter((f) => (f.parentId || null) === folderId)
          : search
          ? allFolders.filter((f) => f.name.toLowerCase().includes(search))
          : [];

      // Filter files
      let visibleFiles = allFiles;

      if (view === "starred") {
        visibleFiles = visibleFiles.filter((f) => f.isStarred);
      } else if (view === "images") {
        visibleFiles = visibleFiles.filter((f) => f.fileKind === "IMAGE");
      } else if (view === "pdfs") {
        visibleFiles = visibleFiles.filter((f) => f.fileKind === "PDF");
      } else if (view === "drive" && !search) {
        visibleFiles = visibleFiles.filter((f) => (f.folderId || null) === folderId);
      }

      if (search) {
        visibleFiles = visibleFiles.filter((f) => {
          const haystack = [
            f.title,
            f.holderName,
            f.cardNumber,
            f.department,
            f.fileName,
            f.fileExtension,
            f.shareToken,
            f.employee?.firstName,
            f.employee?.lastName,
            f.employee?.employeeNumber,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return haystack.includes(search);
        });
      }

      // Sort files
      const sort = options.sort || "newest";
      visibleFiles = [...visibleFiles].sort((a, b) => {
        if (sort === "oldest") return +new Date(a.createdAt) - +new Date(b.createdAt);
        if (sort === "name") return a.title.localeCompare(b.title);
        if (sort === "scans") return (b.scanCount || 0) - (a.scanCount || 0);
        if (sort === "size") return (b.fileSize || 0) - (a.fileSize || 0);
        return +new Date(b.createdAt) - +new Date(a.createdAt);
      });

      return {
        folders: visibleFolders,
        allFolders: allFolders.map((f) => ({
          id: f.id,
          name: f.name,
          parentId: f.parentId,
          color: f.color,
          fileCount: f._count.files,
        })),
        files: visibleFiles,
        breadcrumbs,
        stats,
      };
    });
  }

  static async createFolder(
    organizationId: string,
    actorId: string,
    data: { name: string; parentId?: string | null; color?: string | null }
  ) {
    return withAutoTables(async () => {
      if (data.parentId) {
        const parent = await db.idCardFolder.findFirst({
          where: { id: data.parentId, organizationId },
          select: { id: true },
        });
        if (!parent) throw new Error("Parent folder not found in this company");
      }

      return db.idCardFolder.create({
        data: {
          organizationId,
          name: data.name.trim(),
          parentId: data.parentId || null,
          color: data.color || "#2563eb",
          createdById: actorId,
        },
        include: {
          _count: { select: { files: true, children: true } },
        },
      });
    });
  }

  static async updateFolder(
    organizationId: string,
    folderId: string,
    data: { name?: string; color?: string; parentId?: string | null }
  ) {
    return withAutoTables(async () => {
      const existing = await db.idCardFolder.findFirst({
        where: { id: folderId, organizationId },
      });
      if (!existing) throw new Error("Folder not found");

      if (data.parentId !== undefined && data.parentId === folderId) {
        throw new Error("A folder cannot be placed inside itself");
      }

      return db.idCardFolder.update({
        where: { id: folderId },
        data: {
          ...(data.name !== undefined ? { name: data.name.trim() } : {}),
          ...(data.color !== undefined ? { color: data.color } : {}),
          ...(data.parentId !== undefined ? { parentId: data.parentId || null } : {}),
        },
      });
    });
  }

  static async deleteFolder(organizationId: string, folderId: string) {
    return withAutoTables(async () => {
      const existing = await db.idCardFolder.findFirst({
        where: { id: folderId, organizationId },
      });
      if (!existing) throw new Error("Folder not found");

      // Preserve files and subfolders by moving them up to the deleted folder's parent
      await db.idCardFile.updateMany({
        where: { organizationId, folderId },
        data: { folderId: existing.parentId || null },
      });
      await db.idCardFolder.updateMany({
        where: { organizationId, parentId: folderId },
        data: { parentId: existing.parentId || null },
      });

      await db.idCardFolder.delete({ where: { id: folderId } });
      return { deleted: true, movedToParentId: existing.parentId || null };
    });
  }

  static async createFile(
    organizationId: string,
    actor: { id: string; name: string },
    data: {
      folderId?: string | null;
      employeeId?: string | null;
      title: string;
      holderName?: string | null;
      cardNumber?: string | null;
      department?: string | null;
      notes?: string | null;
      fileName: string;
      storagePath: string;
      fileData: string;
      mimeType: string;
      fileExtension: string;
      fileKind: "IMAGE" | "PDF";
      fileSize: number;
    }
  ) {
    return withAutoTables(async () => {
      if (data.folderId) {
        const folder = await db.idCardFolder.findFirst({
          where: { id: data.folderId, organizationId },
          select: { id: true },
        });
        if (!folder) throw new Error("Target folder not found in this company");
      }

      if (data.employeeId) {
        const emp = await db.employee.findFirst({
          where: { id: data.employeeId, organizationId },
          select: { id: true },
        });
        if (!emp) throw new Error("Linked employee not found in this company");
      }

      const shareToken = await generateUniqueShareToken();

      return db.idCardFile.create({
        data: {
          organizationId,
          folderId: data.folderId || null,
          employeeId: data.employeeId || null,
          shareToken,
          title: data.title.trim(),
          holderName: data.holderName?.trim() || null,
          cardNumber: data.cardNumber?.trim() || null,
          department: data.department?.trim() || null,
          notes: data.notes?.trim() || null,
          fileName: data.fileName,
          storagePath: data.storagePath,
          fileData: data.fileData,
          mimeType: data.mimeType,
          fileExtension: data.fileExtension,
          fileKind: data.fileKind,
          fileSize: data.fileSize,
          isPublicLinkEnabled: true,
          uploadedById: actor.id,
          uploadedByName: actor.name,
        },
        select: METADATA_SELECT,
      });
    });
  }

  static async getFileById(organizationId: string, fileId: string) {
    return withAutoTables(async () => {
      return db.idCardFile.findFirst({
        where: { id: fileId, organizationId },
        select: METADATA_SELECT,
      });
    });
  }

  static async getFileContentById(organizationId: string, fileId: string) {
    return withAutoTables(async () => {
      return db.idCardFile.findFirst({
        where: { id: fileId, organizationId },
        select: {
          id: true,
          organizationId: true,
          fileName: true,
          storagePath: true,
          fileData: true,
          mimeType: true,
          fileExtension: true,
        },
      });
    });
  }

  static async replaceFileContent(
    organizationId: string,
    fileId: string,
    data: {
      fileName: string;
      storagePath: string;
      fileData: string;
      mimeType: string;
      fileExtension: string;
      fileKind: "IMAGE" | "PDF";
      fileSize: number;
    }
  ) {
    return withAutoTables(async () => {
      const existing = await db.idCardFile.findFirst({
        where: { id: fileId, organizationId },
        select: { id: true, storagePath: true },
      });
      if (!existing) throw new Error("ID card file not found");

      const updated = await db.idCardFile.update({
        where: { id: fileId },
        data: {
          fileName: data.fileName,
          storagePath: data.storagePath,
          fileData: data.fileData,
          mimeType: data.mimeType,
          fileExtension: data.fileExtension,
          fileKind: data.fileKind,
          fileSize: data.fileSize,
        },
        select: METADATA_SELECT,
      });
      return { updated, previousStoragePath: existing.storagePath };
    });
  }

  static async updateFile(
    organizationId: string,
    fileId: string,
    data: {
      title?: string;
      holderName?: string | null;
      cardNumber?: string | null;
      department?: string | null;
      notes?: string | null;
      folderId?: string | null;
      employeeId?: string | null;
      isStarred?: boolean;
      isPublicLinkEnabled?: boolean;
      regenerateToken?: boolean;
    }
  ) {
    return withAutoTables(async () => {
      const existing = await db.idCardFile.findFirst({
        where: { id: fileId, organizationId },
      });
      if (!existing) throw new Error("ID card file not found");

      if (data.folderId) {
        const folder = await db.idCardFolder.findFirst({
          where: { id: data.folderId, organizationId },
          select: { id: true },
        });
        if (!folder) throw new Error("Target folder not found in this company");
      }

      if (data.employeeId) {
        const emp = await db.employee.findFirst({
          where: { id: data.employeeId, organizationId },
          select: { id: true },
        });
        if (!emp) throw new Error("Linked employee not found in this company");
      }

      const nextShareToken = data.regenerateToken ? await generateUniqueShareToken() : undefined;

      return db.idCardFile.update({
        where: { id: fileId },
        data: {
          ...(data.title !== undefined ? { title: data.title.trim() } : {}),
          ...(data.holderName !== undefined ? { holderName: data.holderName?.trim() || null } : {}),
          ...(data.cardNumber !== undefined ? { cardNumber: data.cardNumber?.trim() || null } : {}),
          ...(data.department !== undefined ? { department: data.department?.trim() || null } : {}),
          ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
          ...(data.folderId !== undefined ? { folderId: data.folderId || null } : {}),
          ...(data.employeeId !== undefined ? { employeeId: data.employeeId || null } : {}),
          ...(data.isStarred !== undefined ? { isStarred: data.isStarred } : {}),
          ...(data.isPublicLinkEnabled !== undefined ? { isPublicLinkEnabled: data.isPublicLinkEnabled } : {}),
          ...(nextShareToken ? { shareToken: nextShareToken } : {}),
        },
        select: METADATA_SELECT,
      });
    });
  }

  static async deleteFile(organizationId: string, fileId: string) {
    return withAutoTables(async () => {
      const existing = await db.idCardFile.findFirst({
        where: { id: fileId, organizationId },
        select: { id: true, title: true, fileName: true, storagePath: true },
      });
      if (!existing) throw new Error("ID card file not found");

      await db.idCardFile.delete({ where: { id: fileId } });
      return existing;
    });
  }

  static async getFileByShareToken(shareToken: string) {
    return withAutoTables(async () => {
      if (!shareToken || shareToken.length > 64) return null;
      return db.idCardFile.findUnique({
        where: { shareToken },
        select: {
          id: true,
          organizationId: true,
          shareToken: true,
          title: true,
          fileName: true,
          storagePath: true,
          fileData: true,
          mimeType: true,
          fileExtension: true,
          fileKind: true,
          fileSize: true,
          isPublicLinkEnabled: true,
        },
      });
    });
  }

  static async recordScan(fileId: string): Promise<void> {
    try {
      await withAutoTables(() =>
        db.idCardFile.update({
          where: { id: fileId },
          data: {
            scanCount: { increment: 1 },
            lastScannedAt: new Date(),
          },
        })
      );
    } catch {
      // Non-critical analytics update
    }
  }
}
