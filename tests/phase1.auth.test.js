const test = require("node:test");
const assert = require("node:assert");

process.env.NODE_ENV = "test";
process.env.DB_URL = process.env.DB_URL || "postgresql://user:pass@localhost:5432/testdb";
process.env.SUPER_ADMIN_EMAIL = "pradeepsanap154@gmail.com";

const {
    signupSchema,
    profileUpdateSchema,
    hostVerificationSchema,
    resetPasswordSchema,
} = require("../schema.js");
const {
    isSuperAdminUser,
    isApprovedHostUser,
    resolvePostLoginPath,
    isHost,
    isAdmin,
} = require("../middleware.js");
const { PassThrough } = require("stream");
const { validateUploadedFile } = require("../utils/objectStorage.js");
const {
    parseBootstrapArgs,
    readTwoHiddenLinesTTY,
    readPasswordConfirmation,
} = require("../scripts/bootstrapAdmin.js");

function createMockRes() {
    const state = { statusCode: 200, redirectUrl: null, jsonBody: null };
    return {
        state,
        status(code) {
            state.statusCode = code;
            return this;
        },
        redirect(url) {
            state.redirectUrl = url;
            return this;
        },
        json(payload) {
            state.jsonBody = payload;
            return this;
        },
    };
}

test("Phase 1 Schema & Role Escalation Prevention", async (t) => {
    await t.test("signupSchema rejects SUPER_ADMIN and admin roles", () => {
        const { error: e1 } = signupSchema.validate({
            username: "attacker1",
            email: "attacker1@example.com",
            password: "password123",
            role: "SUPER_ADMIN",
        });
        const { error: e2 } = signupSchema.validate({
            username: "attacker2",
            email: "attacker2@example.com",
            password: "password123",
            role: "admin",
        });
        assert.ok(e1 !== undefined);
        assert.ok(e2 !== undefined);
    });

    await t.test("signupSchema accepts GUEST and HOST roles", () => {
        const { error: eGuest } = signupSchema.validate({
            username: "guest_user",
            email: "guest@example.com",
            password: "password123",
            role: "GUEST",
        });
        const { error: eHost } = signupSchema.validate({
            username: "host_user",
            email: "host@example.com",
            password: "password123",
            role: "HOST",
        });
        assert.strictEqual(eGuest, undefined);
        assert.strictEqual(eHost, undefined);
    });

    await t.test("profileUpdateSchema rejects role, hostStatus, and accountStatus fields", () => {
        const { error } = profileUpdateSchema.validate({
            name: "Normal User",
            role: "SUPER_ADMIN",
        });
        assert.ok(error !== undefined);
    });

    await t.test("hostVerificationSchema validates legal details and ID", () => {
        const { error } = hostVerificationSchema.validate({
            legalName: "Rohan Verma",
            phone: "+91 9876543210",
            address: "42 Marine Drive, Mumbai, Maharashtra 400020",
            idType: "PAN",
            idNumber: "ABCDE1234F",
        });
        assert.strictEqual(error, undefined);
    });

    await t.test("resetPasswordSchema requires matching password >= 8 chars", () => {
        const bad = resetPasswordSchema.validate({
            password: "Password123",
            confirmPassword: "Password999",
        });
        const good = resetPasswordSchema.validate({
            password: "Password123",
            confirmPassword: "Password123",
        });
        assert.ok(bad.error !== undefined);
        assert.strictEqual(good.error, undefined);
    });
});

test("Phase 1 RBAC & Host Verification Middleware", async (t) => {
    await t.test("isSuperAdminUser only grants admin access to configured active SUPER_ADMIN_EMAIL", () => {
        assert.strictEqual(
            isSuperAdminUser({
                role: "SUPER_ADMIN",
                accountStatus: "ACTIVE",
                email: "pradeepsanap154@gmail.com",
            }),
            true
        );
        assert.strictEqual(
            isSuperAdminUser({
                role: "SUPER_ADMIN",
                accountStatus: "ACTIVE",
                email: "spoofed@example.com",
            }),
            false
        );
        assert.strictEqual(
            isSuperAdminUser({
                role: "GUEST",
                accountStatus: "ACTIVE",
                email: "pradeepsanap154@gmail.com",
            }),
            false
        );
        assert.strictEqual(
            isSuperAdminUser({
                role: "SUPER_ADMIN",
                accountStatus: "SUSPENDED",
                email: "pradeepsanap154@gmail.com",
            }),
            false
        );
    });

    await t.test("isHost blocks PENDING, REJECTED, SUSPENDED hosts and GUESTs", () => {
        for (const hostStatus of ["PENDING", "REJECTED", "SUSPENDED"]) {
            const req = {
                method: "POST",
                path: "/listings",
                headers: { accept: "application/json" },
                isAuthenticated: () => true,
                user: { id: "u1", role: "HOST", hostStatus, accountStatus: "ACTIVE" },
                flash: () => {},
            };
            const res = createMockRes();
            let nextCalled = false;
            isHost(req, res, () => {
                nextCalled = true;
            });
            assert.strictEqual(nextCalled, false);
            assert.strictEqual(res.state.statusCode, 403);
        }

        const guestReq = {
            method: "GET",
            path: "/listings/new",
            headers: { accept: "text/html" },
            isAuthenticated: () => true,
            user: { id: "u2", role: "GUEST", hostStatus: "NONE", accountStatus: "ACTIVE" },
            flash: () => {},
        };
        const guestRes = createMockRes();
        let guestNext = false;
        isHost(guestReq, guestRes, () => {
            guestNext = true;
        });
        assert.strictEqual(guestNext, false);
        assert.strictEqual(guestRes.state.redirectUrl, "/listings");

        const guestPostReq = { ...guestReq, method: "POST" };
        const guestPostRes = createMockRes();
        let guestPostNext = false;
        isHost(guestPostReq, guestPostRes, () => {
            guestPostNext = true;
        });
        assert.strictEqual(guestPostNext, false);
        assert.strictEqual(guestPostRes.state.statusCode, 403);
    });

    await t.test("isHost allows APPROVED active host", () => {
        const req = {
            method: "POST",
            path: "/listings",
            headers: { accept: "application/json" },
            isAuthenticated: () => true,
            user: { id: "u3", role: "HOST", hostStatus: "APPROVED", accountStatus: "ACTIVE" },
            flash: () => {},
        };
        const res = createMockRes();
        let nextCalled = false;
        isHost(req, res, () => {
            nextCalled = true;
        });
        assert.strictEqual(nextCalled, true);
        assert.strictEqual(isApprovedHostUser(req.user), true);
    });

    await t.test("isAdmin rejects non-super-admin users with 403", () => {
        const req = {
            method: "GET",
            path: "/admin",
            headers: { accept: "application/json" },
            isAuthenticated: () => true,
            user: { id: "u4", role: "HOST", hostStatus: "APPROVED", accountStatus: "ACTIVE", email: "host@example.com" },
            flash: () => {},
        };
        const res = createMockRes();
        let nextCalled = false;
        isAdmin(req, res, () => {
            nextCalled = true;
        });
        assert.strictEqual(nextCalled, false);
        assert.strictEqual(res.state.statusCode, 403);
    });

    await t.test("resolvePostLoginPath routes each role to its proper landing destination", () => {
        assert.strictEqual(
            resolvePostLoginPath({ role: "SUPER_ADMIN", accountStatus: "ACTIVE", email: "pradeepsanap154@gmail.com" }),
            "/admin"
        );
        assert.strictEqual(
            resolvePostLoginPath({ role: "GUEST", accountStatus: "ACTIVE" }),
            "/home"
        );
        assert.strictEqual(
            resolvePostLoginPath({ role: "HOST", hostStatus: "APPROVED", accountStatus: "ACTIVE" }),
            "/host/dashboard"
        );
        assert.strictEqual(
            resolvePostLoginPath({ role: "HOST", hostStatus: "PENDING", accountStatus: "ACTIVE" }),
            "/host/verification-pending"
        );
        assert.strictEqual(
            resolvePostLoginPath({ role: "HOST", hostStatus: "REJECTED", accountStatus: "ACTIVE" }),
            "/host/verification-status"
        );
    });
});

test("Phase 1 Object Storage File Validation", async (t) => {
    await t.test("Accepts valid PNG and PDF magic bytes, rejects spoofed text executable", () => {
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const validPng = validateUploadedFile({ buffer: pngHeader, size: pngHeader.length }, { allowPdf: true });
        assert.strictEqual(validPng.detectedMime, "image/png");
        assert.strictEqual(validPng.ext, ".png");

        const pdfHeader = Buffer.from("%PDF-1.7\n");
        const validPdf = validateUploadedFile({ buffer: pdfHeader, size: pdfHeader.length }, { allowPdf: true });
        assert.strictEqual(validPdf.detectedMime, "application/pdf");

        const fakeExe = Buffer.from("<script>alert(1)</script>");
        assert.throws(() =>
            validateUploadedFile({ buffer: fakeExe, size: fakeExe.length }, { allowPdf: true })
        );
    });
});

test("Phase 1 Super Admin Password Prompt & CLI Argument Helper", async (t) => {
    await t.test("parseBootstrapArgs detects --set-password, npm config forwarding, variants, and Unicode dashes", () => {
        assert.strictEqual(parseBootstrapArgs(["--set-password"], {}).interactive, true);
        assert.strictEqual(parseBootstrapArgs(["--set-password=true"], {}).interactive, true);
        assert.strictEqual(parseBootstrapArgs(["-set-password"], {}).interactive, true);
        assert.strictEqual(parseBootstrapArgs(["\u2013set-password"], {}).interactive, true);
        assert.strictEqual(parseBootstrapArgs([], { npm_config_set_password: "true" }).interactive, true);
        assert.strictEqual(parseBootstrapArgs([], {}).interactive, false);
    });

    await t.test("readTwoHiddenLinesTTY reads both interactive TTY prompts, handles backspace, and supports bracketed paste", async () => {
        const fakeTty = new PassThrough();
        fakeTty.isTTY = true;
        fakeTty.isRaw = false;
        fakeTty.setRawMode = (flag) => {
            fakeTty.isRaw = Boolean(flag);
        };
        const out = new PassThrough();
        const promise = readTwoHiddenLinesTTY("Enter: ", "Confirm: ", fakeTty, out);

        // Simulate bracketed paste + typo + backspace + CRLF across both prompts
        fakeTty.write("\u001b[200~StrongPass!\u001b[201~X\u0008\r\n");
        fakeTty.write("StrongPass!\r\n");

        const result = await promise;
        assert.strictEqual(result.first, "StrongPass!");
        assert.strictEqual(result.confirm, "StrongPass!");
        assert.strictEqual(fakeTty.isRaw, false);
    });

    await t.test("readPasswordConfirmation reads both piped password lines cleanly (including CRLF)", async () => {
        const input = new PassThrough();
        const output = new PassThrough();
        const promise = readPasswordConfirmation({ input, output });
        input.end("StrongAdmin#99\r\nStrongAdmin#99\r\n");

        const result = await promise;
        assert.strictEqual(result.first, "StrongAdmin#99");
        assert.strictEqual(result.confirm, "StrongAdmin#99");
    });

    await t.test("readPasswordConfirmation rejects explicitly when stdin closes before confirmation line", async () => {
        const input = new PassThrough();
        const output = new PassThrough();
        const promise = readPasswordConfirmation({ input, output });
        input.end("OnlyOneLine\n");

        await assert.rejects(() => promise, /stdin closed before input completed/i);
    });
});
