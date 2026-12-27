import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  authEmailCopy,
  isSafeTokenHash,
  loginErrorMessage,
  parseAuthEmailFlow,
  passwordLoginDestination,
  recoveryVerificationPath,
  resetPasswordPath,
  safeInternalPath,
} from "../lib/auth-flow.ts";

test("email auth flow accepts only the explicit first-access value", () => {
  assert.equal(parseAuthEmailFlow("first-access"), "first-access");
  assert.equal(parseAuthEmailFlow("recover"), "recover");
  assert.equal(parseAuthEmailFlow("magiclink"), "recover");
  assert.equal(parseAuthEmailFlow(null), "recover");
});

test("first access and recovery land on the correct reset-password route", () => {
  assert.equal(resetPasswordPath("first-access"), "/reset-password?firstAccess=1");
  assert.equal(resetPasswordPath("recover"), "/reset-password");
  assert.equal(recoveryVerificationPath("first-access"), "/auth/verify?flow=first-access");
  assert.equal(recoveryVerificationPath("recover"), "/auth/verify?flow=recover");
});

test("recovery tokens are bounded and cookie-safe before storage", () => {
  assert.equal(isSafeTokenHash("abcDEF_123-xyz.~"), true);
  assert.equal(isSafeTokenHash("contains=padding"), false);
  assert.equal(isSafeTokenHash("line\nbreak"), false);
  assert.equal(isSafeTokenHash("a".repeat(1025)), false);
  assert.equal(isSafeTokenHash(null), false);
});

test("post-login redirects accept internal paths and reject open redirects", () => {
  assert.equal(safeInternalPath("/dashboard/viajes?today=1", "/dashboard"), "/dashboard/viajes?today=1");
  assert.equal(safeInternalPath("//attacker.example", "/dashboard"), "/dashboard");
  assert.equal(safeInternalPath("/\\attacker.example", "/dashboard"), "/dashboard");
  assert.equal(safeInternalPath("https://attacker.example", "/dashboard"), "/dashboard");
  assert.equal(safeInternalPath("/dashboard\nLocation: https://attacker.example", "/dashboard"), "/dashboard");
  assert.equal(safeInternalPath(null, "/dashboard"), "/dashboard");
});

test("authentication callback preserves valid internal destinations and falls back safely", () => {
  const origin = "https://fornexa.example.invalid";
  const fallback = "/reset-password";
  const cases: Array<[string | null, string]> = [
    [null, fallback],
    ["", fallback],
    ["/reset-password?firstAccess=1", "/reset-password?firstAccess=1"],
    ["/dashboard/viajes?today=1#list", "/dashboard/viajes?today=1#list"],
    ["/", "/"],
    ["//external.example.invalid", fallback],
    ["/\\external.example.invalid", fallback],
    ["/\t/external.example.invalid", fallback],
    ["/\n/external.example.invalid", fallback],
    ["https://external.example.invalid", fallback],
    ["dashboard", fallback],
  ];
  for (const [input, expected] of cases) {
    const requestUrl = new URL("/auth/callback", origin);
    if (input !== null) requestUrl.searchParams.set("next", input);
    const destination = safeInternalPath(requestUrl.searchParams.get("next"), fallback);
    assert.equal(destination, expected);
    assert.equal(new URL(destination, requestUrl.origin).origin, origin);
  }
});

test("callback uses the shared internal path validator for the redirect destination", async () => {
  const source = await readFile(new URL("../app/auth/callback/route.ts", import.meta.url), "utf8");
  assert.match(source, /import\s*\{\s*safeInternalPath\s*\}\s*from\s*"@\/lib\/auth-flow"/);
  assert.match(source, /const next = safeInternalPath\(requestUrl\.searchParams\.get\("next"\), "\/reset-password"\)/);
  assert.match(source, /NextResponse\.redirect\(new URL\(next, requestUrl\.origin\)\)/);
  assert.doesNotMatch(source, /requestedNext\.startsWith/);
});

test("login errors remain useful without leaking raw provider details", () => {
  assert.match(loginErrorMessage("Invalid login credentials"), /correo o la contraseña/i);
  assert.match(loginErrorMessage("Email not confirmed"), /confirmar primero/i);
  assert.match(loginErrorMessage("rate limit exceeded"), /demasiados intentos/i);
  assert.equal(
    loginErrorMessage("unexpected backend detail: user 123 does not exist"),
    "No se ha podido iniciar sesión. Revisa tus datos o inténtalo de nuevo más tarde.",
  );
});

test("first-access email copy is distinct from password recovery", () => {
  assert.equal(authEmailCopy("first-access").tag, "first-access");
  assert.equal(authEmailCopy("recover").tag, "password-recovery");
  assert.notEqual(authEmailCopy("first-access").subject, authEmailCopy("recover").subject);
});


test("password login restores a single unambiguous dashboard deep link", () => {
  const origin = "https://fornexa.example.invalid";
  const accepted = [
    "/dashboard", "/dashboard/", "/dashboard/almacenes?tab=stock",
    "/dashboard/viajes?today=1#list", "/dashboard/almacenes/123-ab?owner=a%26b",
    "/dashboard/almacenes?return=https%3A%2F%2Fexample.invalid",
  ];
  for (const target of accepted) {
    const login = new URL("/login", origin);
    login.searchParams.set("next", target);
    const destination = passwordLoginDestination(login.searchParams.getAll("next"));
    assert.equal(destination, target);
    assert.equal(new URL(destination!, origin).origin, origin);
  }
  const rejected = [
    "", "/login", "/reset-password?firstAccess=1", "/onboarding", "/api/cmr",
    "//external.example.invalid", "https://external.example.invalid",
    "/dashboard-evil", "/dashboard//foo", "/dashboard/../api/cmr",
    "/dashboard/%2e%2e/api/cmr", "/dashboard/%252e%252e/api/cmr",
    "/dashboard/%2f%2fexternal.example.invalid", "/dashboard/%5cfoo",
    "/dashboard/\\foo", "/dashboard/\nfoo", "/dashboard?x=\tfoo",
  ];
  for (const target of rejected) {
    assert.equal(passwordLoginDestination([target]), null, JSON.stringify(target));
  }
  assert.equal(passwordLoginDestination([]), null);
  assert.equal(passwordLoginDestination(["/dashboard/almacenes?tab=stock", "/dashboard/viajes"]), null);
});

test("password login uses the validated destination only after successful sign-in", async () => {
  const source = await readFile(new URL("../app/login/page.tsx", import.meta.url), "utf8");
  const signIn = source.indexOf("await supabase.auth.signInWithPassword");
  const errorBranch = source.indexOf("if (error)", signIn);
  const success = source.indexOf('emitAuthTelemetry("LOGIN_SUCCESS", email)', errorBranch);
  const navigate = source.indexOf('const destination = passwordLoginDestination(searchParams.getAll("next"));', success);
  assert.ok(signIn >= 0 && errorBranch > signIn && success > errorBranch && navigate > success);
  assert.match(source.slice(errorBranch, success), /return;/);
  assert.match(source.slice(navigate), /if \(destination\) router\.push\(destination\);\s*else router\.push\("\/dashboard"\);/);
  assert.equal(source.match(/passwordLoginDestination\(searchParams\.getAll\("next"\)\)/g)?.length, 1);
});
