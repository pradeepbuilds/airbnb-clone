if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env"), quiet: true });
}
process.env.NODE_ENV = "test";

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("crypto");
const path = require("path");
const { spawn } = require("child_process");
const bcrypt = require("bcryptjs");

const { app } = require("../index.js");
const { sequelize, User } = require("../models/db.js");

function createCookieJarClient(baseUrl) {
    const cookies = new Map();

    function getCookieHeader() {
        return Array.from(cookies.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join("; ");
    }

    function storeCookies(setCookieHeaders) {
        if (!setCookieHeaders) return;
        const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
        for (const raw of list) {
            const pair = raw.split(";")[0];
            const eqIdx = pair.indexOf("=");
            if (eqIdx > 0) {
                const name = pair.slice(0, eqIdx).trim();
                const val = pair.slice(eqIdx + 1).trim();
                if (val) cookies.set(name, val);
                else cookies.delete(name);
            }
        }
    }

    async function request(reqPath, { method = "GET", headers = {}, body = null } = {}) {
        const url = new URL(reqPath, baseUrl);
        return new Promise((resolve, reject) => {
            const reqHeaders = { ...headers };
            const cookieStr = getCookieHeader();
            if (cookieStr) reqHeaders.Cookie = cookieStr;

            const req = http.request(url, { method, headers: reqHeaders }, (res) => {
                storeCookies(res.headers["set-cookie"]);
                const chunks = [];
                res.on("data", (d) => chunks.push(d));
                res.on("end", () => {
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        text: Buffer.concat(chunks).toString("utf8"),
                    });
                });
            });
            req.on("error", reject);
            if (body) req.write(body);
            req.end();
        });
    }

    return {
        request,
        getCookie: (name) => cookies.get(name) || null,
        setCookie: (name, val) => cookies.set(name, val),
    };
}

function runBootstrapWithInput(stdinText) {
    return new Promise((resolve, reject) => {
        const child = spawn(
            process.execPath,
            [path.resolve(__dirname, "../scripts/bootstrapAdmin.js"), "--set-password"],
            { cwd: path.resolve(__dirname, ".."), stdio: ["pipe", "pipe", "pipe"] }
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
        child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout, stderr }));
        child.stdin.end(stdinText);
    });
}

function decodeSignedSid(rawCookieVal) {
    // express-session signs cookies as s:<sid>.<hmac>
    const decoded = decodeURIComponent(rawCookieVal || "");
    if (!decoded.startsWith("s:")) return null;
    const dotIdx = decoded.indexOf(".", 2);
    return dotIdx > 2 ? decoded.slice(2, dotIdx) : null;
}

test("Phase 4 Complete Super Admin Login, Bootstrap, Session & RBAC Flow (Live Neon DB)", async (t) => {
    const adminEmail = String(process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
    assert.ok(adminEmail, "SUPER_ADMIN_EMAIL must be configured in .env");

    const origAdmin = await User.findOne({
        where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), adminEmail),
        raw: true,
    });
    assert.ok(origAdmin, "Existing Super Admin row must exist in DB");

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const suffix = crypto.randomBytes(4).toString("hex");
    const createdUserIds = [];
    const createdSessionIds = [];
    // Ephemeral runtime-only password (never logged or saved)
    const ephemeralPass = `Adm!${crypto.randomBytes(8).toString("hex")}9`;

    t.after(async () => {
        try {
            // Restore original DB fields cleanly so existing admin row state is untouched outside tests
            await User.update(
                {
                    password: origAdmin.password,
                    passwordResetTokenHash: origAdmin.passwordResetTokenHash,
                    passwordResetExpiresAt: origAdmin.passwordResetExpiresAt,
                    lastLoginAt: origAdmin.lastLoginAt,
                    role: origAdmin.role,
                    hostStatus: origAdmin.hostStatus,
                    accountStatus: origAdmin.accountStatus,
                },
                { where: { id: origAdmin.id } }
            );
            for (const sid of createdSessionIds) {
                await sequelize.query(`DELETE FROM "session" WHERE sid = :sid;`, {
                    replacements: { sid },
                });
            }
            if (createdUserIds.length > 0) {
                await User.destroy({ where: { id: createdUserIds } });
            }
        } finally {
            await new Promise((resolve) => server.close(resolve));
            await sequelize.close();
        }
    });

    await t.test("1. Existing Super Admin account exists with exact ID and role SUPER_ADMIN", async () => {
        const superAdmins = await User.findAll({ where: { role: "SUPER_ADMIN" }, raw: true });
        assert.strictEqual(superAdmins.length, 1);
        assert.strictEqual(superAdmins[0].id, origAdmin.id);
        assert.strictEqual(superAdmins[0].email.toLowerCase(), adminEmail);
        assert.strictEqual(superAdmins[0].accountStatus, "ACTIVE");
    });

    await t.test("2. bootstrapAdmin.js --set-password updates existing admin password preserving ID and role", async () => {
        const res = await runBootstrapWithInput(`${ephemeralPass}\n${ephemeralPass}\n`);
        assert.strictEqual(res.code, 0, `Bootstrap failed: ${res.stderr}`);
        assert.match(res.stdout, /passwordConfigured=true/);

        const updatedAdmin = await User.findByPk(origAdmin.id);
        assert.strictEqual(updatedAdmin.id, origAdmin.id);
        assert.strictEqual(updatedAdmin.role, "SUPER_ADMIN");
        assert.strictEqual(updatedAdmin.passwordResetTokenHash, null);
        assert.strictEqual(await updatedAdmin.validPassword(ephemeralPass), true);
    });

    const adminClient = createCookieJarClient(baseUrl);
    let firstSid = null;

    await t.test("3. Incorrect password is rejected cleanly", async () => {
        const badRes = await adminClient.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                email: adminEmail,
                password: "WrongPassword#000",
            }).toString(),
        });
        assert.strictEqual(badRes.status, 302);
        assert.strictEqual(badRes.headers.location, "/login");
        const badSid = decodeSignedSid(adminClient.getCookie("wanderlust_sid"));
        if (badSid) createdSessionIds.push(badSid);

        const blockedRes = await adminClient.request("/admin", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(blockedRes.status, 401);
    });

    await t.test("4–7. Admin email (case-insensitive) + correct password logs in, persists session in PG, loads role, renders /admin", async () => {
        const loginRes = await adminClient.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                email: "  PradeepSanap154@GMAIL.COM  ",
                password: ephemeralPass,
            }).toString(),
        });
        assert.strictEqual(loginRes.status, 302);
        assert.strictEqual(loginRes.headers.location, "/admin");

        const rawCookie = adminClient.getCookie("wanderlust_sid");
        assert.ok(rawCookie, "wanderlust_sid session cookie must be set");
        firstSid = decodeSignedSid(rawCookie);
        assert.ok(firstSid);
        createdSessionIds.push(firstSid);

        // Verify PostgreSQL session store contains passport user id
        const [sessRows] = await sequelize.query(`SELECT sess FROM "session" WHERE sid = :sid;`, {
            replacements: { sid: firstSid },
        });
        assert.strictEqual(sessRows.length, 1);
        assert.strictEqual(sessRows[0].sess.passport.user, origAdmin.id);

        // Verify /admin dashboard renders 200 OK
        const dashRes = await adminClient.request("/admin");
        assert.strictEqual(dashRes.status, 200);
        assert.ok(dashRes.text.includes("Administrator Control Center"));
        assert.ok(dashRes.text.includes("SUPER ADMIN"));
    });

    await t.test("8–10. Guest & Host cannot access /admin, and signup cannot create SUPER_ADMIN", async () => {
        const guestPass = await bcrypt.hash("GuestPass123!", 12);
        const hostPass = await bcrypt.hash("HostPass123!", 12);

        const guest = await User.create({
            username: `admintst_g_${suffix}`,
            email: `admintst_g_${suffix}@example.test`,
            password: guestPass,
            role: "GUEST",
            hostStatus: "NONE",
            accountStatus: "ACTIVE",
        });
        const host = await User.create({
            username: `admintst_h_${suffix}`,
            email: `admintst_h_${suffix}@example.test`,
            password: hostPass,
            role: "HOST",
            hostStatus: "APPROVED",
            accountStatus: "ACTIVE",
            isVerified: true,
        });
        createdUserIds.push(guest.id, host.id);

        const guestClient = createCookieJarClient(baseUrl);
        await guestClient.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ email: guest.email, password: "GuestPass123!" }).toString(),
        });
        const gSid = decodeSignedSid(guestClient.getCookie("wanderlust_sid"));
        if (gSid) createdSessionIds.push(gSid);

        const gAdminRes = await guestClient.request("/admin", { headers: { Accept: "application/json" } });
        assert.strictEqual(gAdminRes.status, 403);

        const hostClient = createCookieJarClient(baseUrl);
        await hostClient.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ email: host.email, password: "HostPass123!" }).toString(),
        });
        const hSid = decodeSignedSid(hostClient.getCookie("wanderlust_sid"));
        if (hSid) createdSessionIds.push(hSid);

        const hAdminRes = await hostClient.request("/admin", { headers: { Accept: "application/json" } });
        assert.strictEqual(hAdminRes.status, 403);

        const anonClient = createCookieJarClient(baseUrl);
        const badSignup = await anonClient.request("/signup", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: new URLSearchParams({
                username: `escalate_${suffix}`,
                email: `escalate_${suffix}@example.test`,
                password: "Password123!",
                role: "SUPER_ADMIN",
            }).toString(),
        });
        assert.strictEqual(badSignup.status, 403);
    });

    await t.test("11. Logging out destroys PostgreSQL session and revokes /admin access", async () => {
        const savedCookieBeforeLogout = adminClient.getCookie("wanderlust_sid");
        const logoutRes = await adminClient.request("/logout", { method: "POST" });
        assert.strictEqual(logoutRes.status, 302);
        assert.strictEqual(logoutRes.headers.location, "/login");

        const [sessRows] = await sequelize.query(`SELECT sid FROM "session" WHERE sid = :sid;`, {
            replacements: { sid: firstSid },
        });
        assert.strictEqual(sessRows.length, 0, "Session row must be removed on logout");

        // Replay old cookie manually
        const replayClient = createCookieJarClient(baseUrl);
        replayClient.setCookie("wanderlust_sid", savedCookieBeforeLogout);
        const replayRes = await replayClient.request("/admin", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(replayRes.status, 401);
    });

    await t.test("12. Logging in again creates a new regenerated session and renders /admin", async () => {
        const reLoginRes = await adminClient.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                email: adminEmail,
                password: ephemeralPass,
            }).toString(),
        });
        assert.strictEqual(reLoginRes.status, 302);
        assert.strictEqual(reLoginRes.headers.location, "/admin");

        const secondSid = decodeSignedSid(adminClient.getCookie("wanderlust_sid"));
        assert.ok(secondSid);
        assert.notStrictEqual(secondSid, firstSid, "Re-login must regenerate session ID");
        createdSessionIds.push(secondSid);

        const dashRes = await adminClient.request("/admin");
        assert.strictEqual(dashRes.status, 200);
        assert.ok(dashRes.text.includes("Administrator Control Center"));
    });
});
