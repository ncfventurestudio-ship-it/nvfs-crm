import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return successResponse({
      status: "OK",
      database: "UP",
    });
  } catch (error) {
    console.error("[Health Check Error]:", error);
    return errorResponse("Service temporarily unavailable", "SERVICE_UNAVAILABLE", 503);
  }
}
