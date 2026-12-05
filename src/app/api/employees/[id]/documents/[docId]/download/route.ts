import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { RbacService } from "@/services/rbac.service";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { resolveSafeEmployeeDocPath, isSafeHttpUrl } from "@/lib/file-security";
import { db } from "@/lib/db";
import fs from "fs/promises";
import path from "path";

const SAFE_DOWNLOAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const { id, docId } = await params;

    const targetEmp = await db.employee.findUnique({
      where: { id },
      select: { id: true, organizationId: true },
    });
    if (!targetEmp) {
      return new NextResponse("Employee not found", { status: 404 });
    }
    if (user.roleCode !== "SUPER_ADMIN" && targetEmp.organizationId !== resolveAuthorizedOrgId(user)) {
      return new NextResponse("Forbidden", { status: 403 });
    }

    const canView = await RbacService.canAccessEmployee(user, id);
    if (!canView) {
      return new NextResponse("Forbidden", { status: 403 });
    }

    const doc = await db.employeeDocument.findFirst({
      where: { id: docId, employeeId: id },
    });

    if (!doc) {
      return new NextResponse("Document not found", { status: 404 });
    }

    const safeFilePath = resolveSafeEmployeeDocPath(doc.fileUrl, id);
    if (safeFilePath) {
      try {
        const fileBuffer = await fs.readFile(safeFilePath);
        const safeMime =
          doc.mimeType && SAFE_DOWNLOAD_MIMES.has(doc.mimeType.toLowerCase())
            ? doc.mimeType
            : "application/octet-stream";
        const safeName = encodeURIComponent(path.basename(doc.fileName || "document"));

        return new NextResponse(fileBuffer, {
          status: 200,
          headers: {
            "Content-Type": safeMime,
            "Content-Disposition": `attachment; filename="${safeName}"`,
            "Content-Length": fileBuffer.length.toString(),
            "Cache-Control": "private, no-store, no-cache, must-revalidate",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        return new NextResponse("Document file not found on disk", { status: 404 });
      }
    }

    if (isSafeHttpUrl(doc.fileUrl)) {
      return NextResponse.json(
        { externalUrl: doc.fileUrl },
        {
          status: 200,
          headers: {
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        }
      );
    }

    return new NextResponse("Invalid document path", { status: 400 });
  } catch (error) {
    console.error("[Document Download GET Error]:", error);
    return new NextResponse("Failed to download document", { status: 500 });
  }
}
