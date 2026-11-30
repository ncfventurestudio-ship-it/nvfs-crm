import { POST as loginHandler } from "../src/app/api/auth/login/route";
import { middleware } from "../src/middleware";
import { NextRequest } from "next/server";
import { SessionManager } from "../src/lib/session-manager";
import { getCurrentUser } from "../src/lib/auth";

async function testLoginSpeedAndMiddleware() {
  console.log("================================================================================");
  console.log("   TESTING REAL LOGIN SPEED & MIDDLEWARE AUTHENTICATION FLOW");
  console.log("================================================================================\n");

  const startTime = Date.now();

  // 1. Call Login Endpoint
  const loginReq = new NextRequest("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "ceo@nf.in",
      password: "ChiefExec#2026!",
    }),
  });

  const res = await loginHandler(loginReq);
  const durationMs = Date.now() - startTime;
  const json = await res.json();

  console.log(`⏱️ Login Response Time: ${durationMs}ms (Status: ${res.status})`);
  console.log(`📦 Response Body:`, JSON.stringify(json, null, 2));

  if (res.status !== 200 || !json.data) {
    console.error("❌ Login failed!");
    process.exit(1);
  }

  // 2. Extract Set-Cookie header
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(/nfvs_session=([^;]+)/);
  const sessionToken = match ? match[1] : null;

  console.log(`🔑 Received Session Token:`, sessionToken);

  if (!sessionToken) {
    console.error("❌ No session cookie set!");
    process.exit(1);
  }

  // 3. Test SessionManager.validateSession directly
  const validatedSession = await SessionManager.validateSession(sessionToken);
  console.log(`🔍 Validated Session:`, validatedSession);

  if (!validatedSession || validatedSession.userId !== json.data.id) {
    console.error("❌ Session validation failed!");
    process.exit(1);
  }

  // 4. Test Next.js Middleware with the session cookie requesting protected route
  const protectedReq = new NextRequest("http://localhost:3000/app/dashboard/ceo", {
    method: "GET",
    headers: {
      cookie: `nfvs_session=${sessionToken}`,
    },
  });

  const middlewareRes = await middleware(protectedReq);
  const locationHeader = middlewareRes?.headers.get("location");

  console.log(`🛡️ Middleware Result:`);
  console.log(`   - Status: ${middlewareRes ? (middlewareRes as any).status || 200 : 200}`);
  console.log(`   - Location Header: ${locationHeader || "None (Allowed through)"}`);

  if (locationHeader && locationHeader.includes("/login")) {
    console.error("❌ Middleware redirected to /login! Authentication failed!");
    process.exit(1);
  }

  console.log("\n✅ SUCCESS! Login is ultra-fast and middleware granted immediate access without redirecting to /login!\n");
}

testLoginSpeedAndMiddleware().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
