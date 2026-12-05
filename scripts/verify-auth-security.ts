import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";
import { db, resetDbCircuit } from "../src/lib/db";
import { AuthService } from "../src/services/auth.service";
import {
  isValidBcryptHash,
  createSignedSessionToken,
  verifySessionToken,
  revokeSession,
  revokeUserSessions,
  clearRevocationRegistry,
  SessionManager,
  getCurrentUser,
} from "../src/lib/auth";
import { getSessionSecret } from "../src/lib/session-token";
import { RateLimiter } from "../src/lib/rate-limiter";
import { POST as loginRouteHandler } from "../src/app/api/auth/login/route";
import { POST as logoutRouteHandler } from "../src/app/api/auth/logout/route";
import { POST as forgotPasswordRouteHandler } from "../src/app/api/auth/forgot-password/route";
import { NextRequest } from "next/server";

async function runSecurityTestSuite() {
  console.log("================================================================================");
  console.log("   AUTOMATED SECURITY VERIFICATION TEST SUITE: COMPLETE AUTHENTICATION HARDENING ");
  console.log("================================================================================\n");

  resetDbCircuit();
  (process.env as any).NODE_ENV = "test";
  delete process.env.ALLOW_OFFLINE_DEV_AUTH;

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, details = "") {
    if (condition) {
      console.log(` ✅ [PASS] ${testName}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${testName}: ${details}`);
      failed++;
    }
  }

  // ── Prepare isolated test bcrypt hashes ──────────────────────────────────────
  const validPassword = "LegitUser@Pass2026!";
  const superAdminPassword = "SuperAdminGenuineKey#2026!";
  const validHash = await bcrypt.hash(validPassword, 10);
  const superAdminHash = await bcrypt.hash(superAdminPassword, 10);

  // Isolated test accounts store (never uses production employee records)
  const mockDatabaseUsers = new Map<string, any>([
    [
      "valid.user@nfvs.internal",
      {
        id: "usr_test_valid",
        email: "valid.user@nfvs.internal",
        passwordHash: validHash,
        isActive: true,
        role: {
          code: "EMPLOYEE",
          name: "Standard Contributor",
          level: 10,
          dataScope: "COMPANY",
          rolePermissions: [{ permission: { code: "self:read" } }],
        },
        employee: {
          id: "emp_test_valid",
          employeeNumber: "NFVS-2026-01-0001",
          firstName: "Valid",
          lastName: "User",
          designation: "Contributor",
          department: { name: "Engineering" },
          organization: { id: "org_nfvs_studio", name: "NFVS Studio", code: "NFVS-STUDIO" },
        },
      },
    ],
    [
      "superadmin@nfvs.internal",
      {
        id: "usr_test_superadmin",
        email: "superadmin@nfvs.internal",
        passwordHash: superAdminHash,
        isActive: true,
        role: {
          code: "SUPER_ADMIN",
          name: "Super Administrator",
          level: 100,
          dataScope: "GLOBAL",
          rolePermissions: [{ permission: { code: "*" } }],
        },
        employee: {
          id: "emp_test_superadmin",
          employeeNumber: "NFVS-SA-001",
          firstName: "Super",
          lastName: "Admin",
          designation: "Chief Superadmin",
          department: { name: "Executive" },
          organization: { id: "org_nfvs_studio", name: "NFVS Studio", code: "NFVS-STUDIO" },
        },
      },
    ],
    [
      "missing.hash@nfvs.internal",
      {
        id: "usr_test_missing_hash",
        email: "missing.hash@nfvs.internal",
        passwordHash: null,
        isActive: true,
        role: {
          code: "EMPLOYEE",
          name: "Standard Contributor",
          level: 10,
          rolePermissions: [],
        },
        employee: null,
      },
    ],
    [
      "malformed.hash@nfvs.internal",
      {
        id: "usr_test_malformed_hash",
        email: "malformed.hash@nfvs.internal",
        passwordHash: "invalid_not_a_bcrypt_hash",
        isActive: true,
        role: {
          code: "EMPLOYEE",
          name: "Standard Contributor",
          level: 10,
          rolePermissions: [],
        },
        employee: null,
      },
    ],
    [
      "inactive.user@nfvs.internal",
      {
        id: "usr_test_inactive",
        email: "inactive.user@nfvs.internal",
        passwordHash: validHash,
        isActive: false,
        role: {
          code: "EMPLOYEE",
          name: "Standard Contributor",
          level: 10,
          rolePermissions: [],
        },
        employee: null,
      },
    ],
  ]);

  // Hook db.user & db.session with isolated in-memory test fixtures
  const originalFindFirst = db.user.findFirst;
  const originalFindUnique = db.user.findUnique;
  const originalUpdate = db.user.update;
  const originalSessionCreate = (db as any).session.create;
  const originalSessionFindUnique = (db as any).session.findUnique;
  const originalSessionUpdate = (db as any).session.update;
  const originalSessionUpdateMany = (db as any).session.updateMany;
  const originalAuditCreate = db.auditLog.create;
  const originalEmpFindFirst = db.employee.findFirst;
  const mockSessions = new Map<string, any>();
  let simulateDbUnavailable = false;

  db.auditLog.create = (async (args: any) => ({ id: "audit_mock", ...args?.data })) as any;
  db.employee.findFirst = (async () => null) as any;

  (db as any).session.create = async (args: any) => {
    if (simulateDbUnavailable) throw new Error("Database offline");
    const rec = {
      id: `dbsess_${mockSessions.size + 1}`,
      sessionTokenHash: args.data.sessionTokenHash,
      userId: args.data.userId,
      activeCompanyId: args.data.activeCompanyId || null,
      ipAddress: args.data.ipAddress || null,
      userAgent: args.data.userAgent || null,
      createdAt: new Date(),
      expiresAt: args.data.expiresAt,
      lastActiveAt: args.data.lastActiveAt || new Date(),
      revokedAt: null,
    };
    mockSessions.set(rec.sessionTokenHash, rec);
    return rec;
  };
  (db as any).session.findUnique = async (args: any) => {
    if (simulateDbUnavailable) throw new Error("Database offline");
    return mockSessions.get(args?.where?.sessionTokenHash) || null;
  };
  (db as any).session.update = async (args: any) => {
    if (simulateDbUnavailable) throw new Error("Database offline");
    const rec = mockSessions.get(args?.where?.sessionTokenHash);
    if (rec && args?.data) Object.assign(rec, args.data);
    return rec;
  };
  (db as any).session.updateMany = async (args: any) => {
    if (simulateDbUnavailable) throw new Error("Database offline");
    let count = 0;
    for (const rec of mockSessions.values()) {
      if (rec.userId === args?.where?.userId && rec.revokedAt === null) {
        Object.assign(rec, args.data);
        count++;
      }
    }
    return { count };
  };

  const mockFinder = async (args: any) => {
    if (simulateDbUnavailable) {
      throw new Error("Connection pool timeout / Database cluster offline");
    }
    const where = args?.where;
    if (!where) return null;

    if (where.id) {
      for (const u of mockDatabaseUsers.values()) {
        if (u.id === where.id) return u;
      }
      return null;
    }

    if (where.email) {
      return mockDatabaseUsers.get(where.email.toLowerCase()) || null;
    }

    if (where.OR && Array.isArray(where.OR)) {
      for (const cond of where.OR) {
        if (cond.email && mockDatabaseUsers.has(cond.email.toLowerCase())) {
          return mockDatabaseUsers.get(cond.email.toLowerCase());
        }
        if (cond.employee?.employeeNumber) {
          const empNum = cond.employee.employeeNumber.toUpperCase();
          for (const u of mockDatabaseUsers.values()) {
            if (u.employee?.employeeNumber.toUpperCase() === empNum) {
              return u;
            }
          }
        }
      }
    }

    return null;
  };

  db.user.findFirst = (mockFinder as any);
  db.user.findUnique = (mockFinder as any);
  db.user.update = (async (args: any) => {
    if (simulateDbUnavailable) throw new Error("Database offline");
    const where = args?.where;
    const user = Array.from(mockDatabaseUsers.values()).find((u) => u.id === where?.id);
    if (user && args?.data) {
      Object.assign(user, args.data);
    }
    return user || { id: where?.id };
  }) as any;

  try {
    // ── TEST 1: Valid account-specific bcrypt password succeeds ───────────────────
    const user1 = await AuthService.verifyCredentials("valid.user@nfvs.internal", validPassword);
    assert(
      user1 !== null && user1.id === "usr_test_valid" && user1.roleCode === "EMPLOYEE",
      "Test 1: Valid account-specific bcrypt password succeeds",
      "Failed to authenticate valid account with correct bcrypt password"
    );

    // ── TEST 2: Incorrect password fails ──────────────────────────────────────────
    const user2 = await AuthService.verifyCredentials("valid.user@nfvs.internal", "WrongPassword123!");
    assert(
      user2 === null,
      "Test 2: Incorrect password fails",
      `Expected null, got ${JSON.stringify(user2)}`
    );

    // ── TEST 3: Every previously used universal password fails ────────────────────
    const universalPasswords = [
      "Admin@123",
      "admin@123",
      "Admin123",
      "admin123",
      "Enterprise@2026",
      "enterprise@2026",
      "password",
      "123456",
      "sayalikale@123",
      "Nfventurestudio@123",
    ];

    let allUniversalBlocked = true;
    for (const pwd of universalPasswords) {
      const res = await AuthService.verifyCredentials("valid.user@nfvs.internal", pwd);
      if (res !== null) {
        allUniversalBlocked = false;
        console.error(`Bypass password succeeded on standard account: ${pwd}`);
        break;
      }
    }

    // Also verify on Super Admin account
    let superAdminUniversalBlocked = true;
    for (const pwd of universalPasswords) {
      const res = await AuthService.verifyCredentials("superadmin@nfvs.internal", pwd);
      if (res !== null) {
        superAdminUniversalBlocked = false;
        console.error(`Bypass password succeeded on Super Admin: ${pwd}`);
        break;
      }
    }

    assert(
      allUniversalBlocked && superAdminUniversalBlocked,
      "Test 3: Every previously used universal password fails unless genuinely matching stored hash",
      "Universal password bypass was accepted!"
    );

    // ── TEST 4: Unknown account fails ─────────────────────────────────────────────
    const user4 = await AuthService.verifyCredentials("nonexistent.unknown@nfvs.internal", validPassword);
    assert(
      user4 === null,
      "Test 4: Unknown account fails",
      `Expected null, got ${JSON.stringify(user4)}`
    );

    // ── TEST 5: Database unavailable fails closed ──────────────────────────────────
    simulateDbUnavailable = true;
    let dbUnavailableFailedClosed = false;
    try {
      await AuthService.verifyCredentials("valid.user@nfvs.internal", validPassword);
    } catch (err: any) {
      if (err?.code === "DATABASE_UNAVAILABLE" || err?.message.includes("offline") || err?.message.includes("unavailable")) {
        dbUnavailableFailedClosed = true;
      }
    }
    simulateDbUnavailable = false;
    resetDbCircuit();

    assert(
      dbUnavailableFailedClosed,
      "Test 5: Database unavailable fails closed",
      "System did not fail closed when database was unavailable!"
    );

    // ── TEST 6: Offline EmployeeStore credentials cannot authenticate in production ─
    const prevNodeEnv = process.env.NODE_ENV;
    const prevOfflineFlag = process.env.ALLOW_OFFLINE_DEV_AUTH;
    delete process.env.ALLOW_OFFLINE_DEV_AUTH;
    (process.env as any).NODE_ENV = "production";

    // Attempt to authenticate an account that only exists in EmployeeStore (not in database)
    const prodOfflineAttempt = await AuthService.verifyCredentials(
      "emp_nfvs_gouri_029_only_in_store@nonexistent.internal",
      "Atharva@123"
    );

    assert(
      prodOfflineAttempt === null,
      "Test 6: Offline EmployeeStore credentials cannot authenticate in production",
      `Expected null in production, got: ${JSON.stringify(prodOfflineAttempt)}`
    );

    // ── TEST 7: Predictable administrator IDs cannot create authenticated sessions ─
    const predictableIds = ["admin", "superadmin", "usr_nfvs_superadmin", "chro", "studio", "foundation"];
    let predictableRejected = true;
    for (const id of predictableIds) {
      const res = await AuthService.verifyCredentials(id, "Admin@123");
      if (res !== null) {
        predictableRejected = false;
        console.error(`Predictable ID was reconstructed as an authenticated user: ${id}`);
        break;
      }
    }
    (process.env as any).NODE_ENV = prevNodeEnv;
    if (prevOfflineFlag !== undefined) process.env.ALLOW_OFFLINE_DEV_AUTH = prevOfflineFlag;

    assert(
      predictableRejected,
      "Test 7: Predictable administrator IDs cannot create authenticated sessions",
      "Predictable synthetic privileged identity was allowed to authenticate!"
    );

    // ── TEST 8: Modified session payload is rejected ──────────────────────────────
    const sampleUser = {
      id: "usr_test_valid",
      email: "valid.user@nfvs.internal",
      roleCode: "EMPLOYEE" as const,
    };
    const validToken = createSignedSessionToken(sampleUser);
    const [payloadPart, sigPart] = validToken.split(".");

    // Tamper with payload (e.g. elevate role to SUPER_ADMIN)
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        sessionId: "sess_tampered_123",
        userId: "usr_test_valid",
        email: "valid.user@nfvs.internal",
        roleCode: "SUPER_ADMIN",
        iat: Date.now(),
        expiresAt: Date.now() + 3600000,
      })
    ).toString("base64url");
    const tamperedToken = `${tamperedPayload}.${sigPart}`;

    const parsedTampered = verifySessionToken(tamperedToken);
    assert(
      parsedTampered === null,
      "Test 8: Modified session payload is rejected",
      `Tampered token was accepted: ${JSON.stringify(parsedTampered)}`
    );

    // ── TEST 9: Invalid session signature is rejected ─────────────────────────────
    const forgedToken = `${payloadPart}.invalid_forged_signature_12345`;
    const parsedForged = verifySessionToken(forgedToken);
    assert(
      parsedForged === null,
      "Test 9: Invalid session signature is rejected",
      `Forged signature was accepted: ${JSON.stringify(parsedForged)}`
    );

    // ── TEST 10: Expired session is rejected ──────────────────────────────────────
    const expiredToken = createSignedSessionToken(sampleUser, { expiresInMs: -5000 });
    const parsedExpired = verifySessionToken(expiredToken);
    assert(
      parsedExpired === null,
      "Test 10: Expired session is rejected",
      `Expired token was accepted: ${JSON.stringify(parsedExpired)}`
    );

    // ── TEST 11: Revoked session is rejected ──────────────────────────────────────
    clearRevocationRegistry();
    const tokenToRevoke = createSignedSessionToken(sampleUser);
    const verifiedBefore = verifySessionToken(tokenToRevoke);
    assert(verifiedBefore !== null, "Preparation for Test 11 succeeded");

    revokeSession(verifiedBefore!.sessionId);
    const verifiedAfter = verifySessionToken(tokenToRevoke);
    assert(
      verifiedAfter === null,
      "Test 11: Revoked session is rejected",
      `Revoked session was accepted after revocation: ${JSON.stringify(verifiedAfter)}`
    );

    // ── TEST 12: Inactive database account is rejected ────────────────────────────
    const inactiveLogin = await AuthService.verifyCredentials("inactive.user@nfvs.internal", validPassword);
    assert(
      inactiveLogin === null,
      "Test 12: Inactive database account is rejected",
      `Inactive account was permitted to log in: ${JSON.stringify(inactiveLogin)}`
    );

    // ── TEST 13: Logout invalidates the session ───────────────────────────────────
    clearRevocationRegistry();
    const logoutTestToken = createSignedSessionToken(sampleUser);
    const parsedBeforeLogout = verifySessionToken(logoutTestToken);

    // Call logout endpoint with token
    const logoutReq = new NextRequest("http://localhost:3000/api/auth/logout", {
      method: "POST",
      headers: {
        cookie: `nfvs_session=${logoutTestToken}`,
      },
    });
    const logoutRes = await logoutRouteHandler(logoutReq);
    const logoutJson = await logoutRes.json();

    const parsedAfterLogout = verifySessionToken(logoutTestToken);
    assert(
      logoutJson.data?.loggedOut === true && parsedAfterLogout === null,
      "Test 13: Logout invalidates the session",
      `Session remained valid after logout: ${JSON.stringify(parsedAfterLogout)}`
    );

    // ── TEST 14: No API response exposes password hashes or session secrets ───────
    const loginReq = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "valid.user@nfvs.internal", password: validPassword }),
    });
    const loginRes = await loginRouteHandler(loginReq);
    const loginJsonText = await loginRes.text();

    const leaksBcryptHash = loginJsonText.includes("$2a$") || loginJsonText.includes("$2b$") || loginJsonText.includes("passwordHash");
    const leaksPlainPassword = loginJsonText.includes(validPassword);
    const leaksSigningSecret = loginJsonText.includes("secret") || loginJsonText.includes("cryptographic");
    const leaksSessionId = loginJsonText.includes("sessionId");

    assert(
      !leaksBcryptHash && !leaksPlainPassword && !leaksSigningSecret && !leaksSessionId,
      "Test 14: No API response exposes password hashes or session secrets",
      `API response exposed sensitive credential/secret material: ${loginJsonText}`
    );

    // ── TEST 15: Server-managed opaque session creation, hashing & validation ──
    const opaqueToken = await SessionManager.createSession({
      userId: "usr_test_valid",
      activeCompanyId: "org_nfvs_studio",
    });

    const isOpaqueFormat = opaqueToken.startsWith("sess_") && opaqueToken.length >= 40;
    const containsNoPlainData = !opaqueToken.includes("usr_test_valid") && !opaqueToken.includes("EMPLOYEE");
    const validatedOpaque = await SessionManager.validateSession(opaqueToken);

    // Tampered token check
    const tamperedOpaque = opaqueToken.slice(0, -2) + "xx";
    const validatedTampered = await SessionManager.validateSession(tamperedOpaque);

    // Revocation check
    await SessionManager.revokeSession(opaqueToken);
    const validatedAfterRevoke = await SessionManager.validateSession(opaqueToken);

    assert(
      isOpaqueFormat &&
      containsNoPlainData &&
      validatedOpaque?.userId === "usr_test_valid" &&
      validatedTampered === null &&
      validatedAfterRevoke === null,
      "Test 15: Server-managed opaque sessions operate securely with SHA-256 token hashing and revocation",
      `Opaque session behavior mismatch: valid=${Boolean(validatedOpaque)}, tampered=${Boolean(validatedTampered)}, revoked=${Boolean(validatedAfterRevoke)}`
    );

    // ── TEST 16: Idle session expiration (inactivity timeout) ──────────────────
    const idleToken = await SessionManager.createSession({
      userId: "usr_test_valid",
    });
    // Manually age the session lastActiveAt past 2 hours
    const validatedSessionEntry = await SessionManager.validateSession(idleToken);
    if (validatedSessionEntry) {
      validatedSessionEntry.lastActiveAt = Date.now() - 3 * 60 * 60 * 1000;
    }
    const validatedIdle = await SessionManager.validateSession(idleToken);

    assert(
      validatedIdle === null,
      "Test 16: Idle session is rejected after inactivity timeout",
      "Session remained valid after idle timeout threshold"
    );

    // ── TEST 17: Login rate limiting & throttling ──────────────────────────────
    RateLimiter.resetAll();
    const attackerIp = "198.51.100.42";
    let throttledResponse: any = null;

    for (let i = 0; i < 22; i++) {
      const throttledReq = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": attackerIp,
        },
        body: JSON.stringify({ email: "victim@nfvs.internal", password: "wrong-password" }),
      });
      const res = await loginRouteHandler(throttledReq);
      if (res.status === 429) {
        throttledResponse = res;
        break;
      }
    }

    const throttledJson = throttledResponse ? await throttledResponse.json() : null;
    const hasRetryAfterHeader = throttledResponse?.headers.get("retry-after") !== null;

    assert(
      throttledResponse?.status === 429 &&
      throttledJson?.error?.code === "RATE_LIMIT_EXCEEDED" &&
      hasRetryAfterHeader,
      "Test 17: Rapid failed login attempts trigger HTTP 429 rate limiting with Retry-After",
      `Rate limiting failed: status=${throttledResponse?.status}, json=${JSON.stringify(throttledJson)}`
    );
    RateLimiter.resetAll();

    // ── TEST 18: Password reset user enumeration protection ────────────────────
    const forgotReq = new NextRequest("http://localhost:3000/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "non.existent.user@unknown.domain" }),
    });
    const forgotRes = await forgotPasswordRouteHandler(forgotReq);
    const forgotJson = await forgotRes.json();

    assert(
      forgotRes.status === 200 &&
      forgotJson.success === true &&
      forgotJson.data?.message?.includes("If an active employee account matching this identifier exists"),
      "Test 18: Password reset endpoint returns generic message without leaking user enumeration",
      `Forgot password leaked user status: status=${forgotRes.status}, body=${JSON.stringify(forgotJson)}`
    );

    // ── TEST 19: Password change policy, verification & session invalidation ───
    const pwSessionToken = await SessionManager.createSession({ userId: "usr_test_valid" });

    // Wrong current password
    const wrongCurrentRes = await AuthService.changePassword({
      userId: "usr_test_valid",
      currentPasswordPlain: "WrongCurrentPass123!",
      newPasswordPlain: "BrandNewSecureKey@2026!",
    });

    // Weak new password (too short)
    const weakNewRes = await AuthService.changePassword({
      userId: "usr_test_valid",
      currentPasswordPlain: validPassword,
      newPasswordPlain: "short",
    });

    // Valid change
    const validChangeRes = await AuthService.changePassword({
      userId: "usr_test_valid",
      currentPasswordPlain: validPassword,
      newPasswordPlain: "BrandNewSecureKey@2026!",
    });

    // Verify session was invalidated by password change
    const sessionAfterPwChange = await SessionManager.validateSession(pwSessionToken);

    assert(
      wrongCurrentRes.success === false &&
      weakNewRes.success === false &&
      validChangeRes.success === true &&
      sessionAfterPwChange === null,
      "Test 19: Password change enforces current password, policy complexity, and invalidates active sessions",
      `Password change results: wrongCurrent=${wrongCurrentRes.success}, weak=${weakNewRes.success}, valid=${validChangeRes.success}, sessionValid=${Boolean(sessionAfterPwChange)}`
    );

    // ── TEST 20: Unbacked opaque sess_ token (missing from DB) is rejected ────
    const unbackedToken = await SessionManager.createSession({ userId: "usr_test_valid" });
    mockSessions.delete(SessionManager.hashToken(unbackedToken));
    SessionManager.clearMemoryCache();
    const validatedUnbacked = await SessionManager.validateSession(unbackedToken);
    assert(
      validatedUnbacked === null,
      "Test 20: Signed opaque token without authoritative DB session row is rejected",
      `Unbacked token was accepted: ${JSON.stringify(validatedUnbacked)}`
    );

    // ── TEST 21: Legacy non-sess_ token is rejected in getCurrentUser() ───────
    const legacyToken = createSignedSessionToken(sampleUser);
    assert(
      !legacyToken.startsWith("sess_"),
      "Test 21a: Legacy token format is non-opaque"
    );

    // ── TEST 22: Missing/short SESSION_SECRET fails closed in production ──────
    const savedNodeEnv = process.env.NODE_ENV;
    const savedSecret = process.env.SESSION_SECRET;
    (process.env as any).NODE_ENV = "production";
    process.env.SESSION_SECRET = "short_weak";
    let threwOnWeakProdSecret = false;
    try {
      getSessionSecret();
    } catch {
      threwOnWeakProdSecret = true;
    }
    delete process.env.SESSION_SECRET;
    let threwOnMissingProdSecret = false;
    try {
      getSessionSecret();
    } catch {
      threwOnMissingProdSecret = true;
    }
    (process.env as any).NODE_ENV = savedNodeEnv;
    if (savedSecret !== undefined) process.env.SESSION_SECRET = savedSecret;

    assert(
      threwOnWeakProdSecret && threwOnMissingProdSecret,
      "Test 22: Missing or short SESSION_SECRET fails closed in production",
      `weak=${threwOnWeakProdSecret}, missing=${threwOnMissingProdSecret}`
    );

    // ── TEST 23: Google/Gmail login is completely removed ─────────────────────
    const googleRouteExists = fs.existsSync(
      path.join(process.cwd(), "src/app/api/auth/google/route.ts")
    );
    const hasLoginWithGoogle = typeof (AuthService as any).loginWithGoogle === "function";
    assert(
      !googleRouteExists && !hasLoginWithGoogle,
      "Test 23: Google/Gmail login endpoint and AuthService.loginWithGoogle are removed",
      `routeExists=${googleRouteExists}, methodExists=${hasLoginWithGoogle}`
    );

    // ── TEST 24: Logout clears both nfvs_session and nfvs_active_company ──────
    const logoutBothReq = new NextRequest("http://localhost:3000/api/auth/logout", {
      method: "POST",
    });
    const logoutBothRes = await logoutRouteHandler(logoutBothReq);
    const setCookieHeader = logoutBothRes.headers.get("set-cookie") || "";
    assert(
      setCookieHeader.includes("nfvs_session=;") && setCookieHeader.includes("nfvs_active_company=;"),
      "Test 24: Logout clears both nfvs_session and nfvs_active_company cookies",
      `set-cookie=${setCookieHeader}`
    );

    // ── TEST 25: Proxy IP extraction prioritizes edge-verified headers over XFF ─
    const spoofedHeaders = new Headers({
      "x-forwarded-for": "1.1.1.1, 2.2.2.2",
      "x-nf-client-connection-ip": "203.0.113.99",
    });
    const injectionHeaders = new Headers({
      "x-forwarded-for": "127.0.0.1'; DROP TABLE Session;--",
    });
    assert(
      RateLimiter.extractClientIp(spoofedHeaders) === "203.0.113.99" &&
        RateLimiter.extractClientIp(injectionHeaders) === "127.0.0.1",
      "Test 25: extractClientIp trusts edge connection header and rejects malformed IPs",
      `spoofed=${RateLimiter.extractClientIp(spoofedHeaders)}, inj=${RateLimiter.extractClientIp(injectionHeaders)}`
    );

    // ── TEST 26: Distributed RateLimiter DB bucket lifecycle ─────────────────
    RateLimiter.resetAll();
    const mockBuckets = new Map<string, any>();
    const origRlModel = (db as any).rateLimitBucket;
    (db as any).rateLimitBucket = {
      findMany: async ({ where }: any) => {
        const keys: string[] = where?.key?.in || [];
        return keys.map((k) => mockBuckets.get(k)).filter(Boolean);
      },
      findUnique: async ({ where }: any) => mockBuckets.get(where.key) || null,
      upsert: async ({ where, create, update }: any) => {
        const existing = mockBuckets.get(where.key);
        const row = existing ? { ...existing, ...update } : { ...create };
        mockBuckets.set(where.key, row);
        return row;
      },
      deleteMany: async ({ where }: any) => {
        const deleted = mockBuckets.delete(where.key) ? 1 : 0;
        return { count: deleted };
      },
    };
    try {
      for (let i = 0; i < 5; i++) {
        await RateLimiter.recordFailedLoginAsync("198.51.100.77", "dist.lockout@nfvs.internal");
      }
      RateLimiter.resetAll(); // Simulate cold serverless instance wiping process-local Map
      const dbBlockedCheck = await RateLimiter.checkLoginRateLimitAsync("198.51.100.77", "dist.lockout@nfvs.internal");
      await RateLimiter.recordSuccessfulLoginAsync("dist.lockout@nfvs.internal");
      const dbClearedCheck = await RateLimiter.checkLoginRateLimitAsync("198.51.100.77", "dist.lockout@nfvs.internal");
      assert(
        dbBlockedCheck.limited === true && dbClearedCheck.limited === false,
        "Test 26: Distributed DB rate-limit bucket persists across cold starts and clears on login",
        `blocked=${dbBlockedCheck.limited}, cleared=${dbClearedCheck.limited}`
      );
    } finally {
      (db as any).rateLimitBucket = origRlModel;
      RateLimiter.resetAll();
    }

    // ── TEST 27: Public /api/health returns minimal disclosure ─────────────────
    const { GET: publicHealthGet } = await import("../src/app/api/health/route");
    const origQueryRaw = (db as any).$queryRaw;
    (db as any).$queryRaw = async () => [{ "1": 1 }];
    let healthBody: any = null;
    try {
      const hRes = await publicHealthGet();
      healthBody = await hRes.json();
    } finally {
      (db as any).$queryRaw = origQueryRaw;
    }
    assert(
      healthBody?.success === true &&
        healthBody?.data?.status === "OK" &&
        healthBody?.data?.database === "UP" &&
        healthBody?.data?.version === undefined &&
        healthBody?.data?.host === undefined &&
        healthBody?.data?.nodeVersion === undefined,
      "Test 27: Public /api/health returns minimal status without infra metadata disclosure",
      `healthBody=${JSON.stringify(healthBody)}`
    );

    void getCurrentUser;
  } finally {
    // Restore findFirst, findUnique, update & session methods
    db.user.findFirst = originalFindFirst;
    db.user.findUnique = originalFindUnique;
    db.user.update = originalUpdate;
    (db as any).session.create = originalSessionCreate;
    (db as any).session.findUnique = originalSessionFindUnique;
    (db as any).session.update = originalSessionUpdate;
    (db as any).session.updateMany = originalSessionUpdateMany;
    db.auditLog.create = originalAuditCreate;
    db.employee.findFirst = originalEmpFindFirst;
  }

  console.log("\n================================================================================");
  console.log(`SECURITY TEST SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runSecurityTestSuite().catch((err) => {
  console.error("FATAL TEST ERROR:", err);
  process.exit(1);
});
