if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("node:crypto");

const { app } = require("../index.js");
const { sequelize, User, Listing, HostVerification, AdminAuditLog, Notification } = require("../models/db.js");
const { storageDriver } = require("../utils/objectStorage.js");
const adminController = require("../controllers/admin.js");

function createCookieJarClient(baseUrl) {
    let cookies = new Map();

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

    async function request(path, { method = "GET", headers = {}, body = null } = {}) {
        const url = new URL(path, baseUrl);
        return new Promise((resolve, reject) => {
            const reqHeaders = { ...headers };
            const cookieStr = getCookieHeader();
            if (cookieStr) reqHeaders.Cookie = cookieStr;

            const req = http.request(
                url,
                { method, headers: reqHeaders },
                (res) => {
                    storeCookies(res.headers["set-cookie"]);
                    const chunks = [];
                    res.on("data", (d) => chunks.push(d));
                    res.on("end", () => {
                        const buf = Buffer.concat(chunks);
                        resolve({
                            status: res.statusCode,
                            headers: res.headers,
                            text: buf.toString("utf8"),
                            buffer: buf,
                        });
                    });
                }
            );
            req.on("error", reject);
            if (body) req.write(body);
            req.end();
        });
    }

    return { request, clearCookies: () => cookies.clear() };
}

test("Phase 1 Live Neon DB & HTTP Auth / Host Verification Integration", async (t) => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const createdUserIds = [];
    const createdListingIds = [];
    const storedDocKeys = [];
    const suffix = crypto.randomBytes(4).toString("hex");
    const guestEmail = `test_guest_${suffix}@example.test`;
    const hostEmail = `test_host_${suffix}@example.test`;
    const adminEmail = process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase();

    t.after(async () => {
        try {
            if (createdListingIds.length > 0) {
                await Listing.destroy({ where: { id: createdListingIds } });
            }
            if (createdUserIds.length > 0) {
                await Notification.destroy({ where: { senderId: createdUserIds } });
                await Notification.destroy({ where: { recipientId: createdUserIds } });
                await AdminAuditLog.destroy({ where: { targetId: createdUserIds } });
                await HostVerification.destroy({ where: { userId: createdUserIds } });
                await User.destroy({ where: { id: createdUserIds } });
            }
            for (const key of storedDocKeys) {
                await storageDriver.deleteObject(key);
            }
        } finally {
            await new Promise((resolve) => server.close(resolve));
            await sequelize.close();
        }
    });

    await t.test("Super Admin exists exclusively for configured SUPER_ADMIN_EMAIL", async () => {
        const superAdmins = await User.findAll({ where: { role: "SUPER_ADMIN" } });
        assert.strictEqual(superAdmins.length, 1);
        assert.strictEqual(superAdmins[0].email.toLowerCase(), adminEmail);

        const legacyAdmin = await User.findOne({ where: { email: "admin@wanderlust.com" } });
        if (legacyAdmin) {
            assert.notStrictEqual(legacyAdmin.role, "SUPER_ADMIN");
        }
    });

    await t.test("Login page does not render main website navbar or demo buttons", async () => {
        const client = createCookieJarClient(baseUrl);
        const res = await client.request("/login");
        assert.strictEqual(res.status, 200);
        assert.ok(!res.text.includes("demo-fill-btn"));
        assert.ok(!res.text.includes("navbar-search-pill"));
    });

    await t.test("Public signup rejects SUPER_ADMIN and admin role attempts", async () => {
        const client = createCookieJarClient(baseUrl);
        const payload = new URLSearchParams({
            username: `badadmin_${suffix}`,
            name: "Bad Admin",
            email: `bad_${suffix}@example.test`,
            password: "Password123!",
            role: "SUPER_ADMIN",
        }).toString();

        const res = await client.request("/signup", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: payload,
        });
        assert.strictEqual(res.status, 403);
    });

    await t.test("Guest signup redirects to /listings, blocks profile role escalation and host/admin routes", async () => {
        const client = createCookieJarClient(baseUrl);
        const signupPayload = new URLSearchParams({
            username: `guest_${suffix}`,
            name: "Test Guest",
            email: guestEmail,
            password: "Password123!",
            role: "GUEST",
        }).toString();

        const signupRes = await client.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: signupPayload,
        });
        assert.strictEqual(signupRes.status, 302);
        assert.strictEqual(signupRes.headers.location, "/home");

        const guestUser = await User.findOne({ where: { email: guestEmail } });
        assert.ok(guestUser);
        assert.strictEqual(guestUser.role, "GUEST");
        assert.strictEqual(guestUser.avatarUrl, null);
        createdUserIds.push(guestUser.id);

        // Attempt role escalation via /profile
        const escPayload = new URLSearchParams({
            name: "Hacked Guest",
            role: "SUPER_ADMIN",
        }).toString();
        const escRes = await client.request("/profile", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: escPayload,
        });
        assert.strictEqual(escRes.status, 403);

        await guestUser.reload();
        assert.strictEqual(guestUser.role, "GUEST");

        // Attempt admin access
        const adminRes = await client.request("/admin", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(adminRes.status, 403);

        // Attempt listing creation as guest
        const hostRes = await client.request("/listings/new", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(hostRes.status, 403);
    });

    await t.test("Host verification lifecycle: PENDING blocked -> DB trigger blocks -> REJECTED -> APPROVED -> publishes", async () => {
        const hostClient = createCookieJarClient(baseUrl);
        const signupPayload = new URLSearchParams({
            username: `host_${suffix}`,
            name: "Test Host",
            email: hostEmail,
            password: "Password123!",
            role: "HOST",
        }).toString();

        const signupRes = await hostClient.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: signupPayload,
        });
        assert.strictEqual(signupRes.status, 302);
        assert.strictEqual(signupRes.headers.location, "/host/verification");

        const hostUser = await User.findOne({ where: { email: hostEmail } });
        assert.ok(hostUser);
        assert.strictEqual(hostUser.role, "HOST");
        assert.strictEqual(hostUser.hostStatus, "PENDING");
        createdUserIds.push(hostUser.id);

        // Pending host blocked from creating listing via HTTP
        const postListingRes = await hostClient.request("/listings", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: new URLSearchParams({
                "listing[title]": "Unauthorized Stay",
                "listing[description]": "Attempted before host approval",
                "listing[price]": "1500",
                "listing[location]": "Goa",
                "listing[country]": "India",
            }).toString(),
        });
        assert.strictEqual(postListingRes.status, 403);

        // Pending host ALSO blocked at PostgreSQL trigger level!
        await assert.rejects(
            () =>
                Listing.create({
                    title: "Direct DB Bypass Attempt",
                    description: "Should be blocked by PostgreSQL trigger",
                    price: 2000,
                    location: "Goa",
                    country: "India",
                    ownerId: hostUser.id,
                    status: "PENDING",
                }),
            /Host verification is required/
        );

        // Submit verification with private PNG multipart upload
        const boundary = `----WanderBoundary${suffix}`;
        const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        const parts = [
            `--${boundary}\r\nContent-Disposition: form-data; name="legalName"\r\n\r\nTest Host Legal\r\n`,
            `--${boundary}\r\nContent-Disposition: form-data; name="phone"\r\n\r\n+919876543210\r\n`,
            `--${boundary}\r\nContent-Disposition: form-data; name="address"\r\n\r\n123 Beach Road, Panaji, Goa\r\n`,
            `--${boundary}\r\nContent-Disposition: form-data; name="idType"\r\n\r\nPAN\r\n`,
            `--${boundary}\r\nContent-Disposition: form-data; name="idNumber"\r\n\r\nABCDE1234F\r\n`,
            `--${boundary}\r\nContent-Disposition: form-data; name="documents"; filename="id.png"\r\nContent-Type: image/png\r\n\r\n`,
        ];
        const bodyBuf = Buffer.concat([
            Buffer.from(parts.join("")),
            pngBytes,
            Buffer.from(`\r\n--${boundary}--\r\n`),
        ]);

        const verifRes = await hostClient.request("/host/verification", {
            method: "POST",
            headers: {
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                "Content-Length": bodyBuf.length,
            },
            body: bodyBuf,
        });
        assert.strictEqual(verifRes.status, 302);
        assert.strictEqual(verifRes.headers.location, "/host/verification-pending");

        const verification = await HostVerification.findOne({ where: { userId: hostUser.id } });
        assert.ok(verification);
        assert.strictEqual(verification.status, "PENDING");
        assert.strictEqual(verification.idNumberLast4, "234F");
        assert.strictEqual(verification.documents.length, 1);
        storedDocKeys.push(verification.documents[0].key);

        // Unauthenticated user cannot view private verification document
        const anonClient = createCookieJarClient(baseUrl);
        const anonDocRes = await anonClient.request(
            `/host/verification/documents/${verification.id}/0`,
            { headers: { Accept: "application/json" } }
        );
        assert.strictEqual(anonDocRes.status, 401);

        // Owning host CAN view their own uploaded verification document
        const ownDocRes = await hostClient.request(`/host/verification/documents/${verification.id}/0`);
        assert.strictEqual(ownDocRes.status, 200);

        // Admin rejects host with reason -> audit log recorded -> host remains blocked
        const superAdmin = await User.findOne({ where: { role: "SUPER_ADMIN" } });
        const mkMockRes = () => ({ redirect: () => {} });
        await adminController.rejectHost(
            { params: { userId: hostUser.id }, body: { reason: "Blurry ID document" }, user: superAdmin, flash: () => {} },
            mkMockRes()
        );
        await hostUser.reload();
        assert.strictEqual(hostUser.hostStatus, "REJECTED");

        const rejectLog = await AdminAuditLog.findOne({
            where: { targetId: hostUser.id, action: "HOST_REJECTED" },
        });
        assert.ok(rejectLog);
        assert.strictEqual(rejectLog.reason, "Blurry ID document");

        // Rejected host still blocked by HTTP middleware
        const rejectedRes = await hostClient.request("/listings/new", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(rejectedRes.status, 403);

        // Admin approves host -> audit log recorded -> host can publish
        await adminController.approveHost(
            { params: { userId: hostUser.id }, body: {}, user: superAdmin, flash: () => {} },
            mkMockRes()
        );
        await hostUser.reload();
        assert.strictEqual(hostUser.hostStatus, "APPROVED");

        // Approved host CAN now create a listing (saved as PENDING for moderation)
        const approvedCreateRes = await hostClient.request("/listings", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                "listing[title]": `Approved Host Villa ${suffix}`,
                "listing[description]": "A verified host property listing created during Phase 1 test.",
                "listing[price]": "4200",
                "listing[location]": "Goa",
                "listing[country]": "India",
                "listing[category]": "Villas",
            }).toString(),
        });
        assert.strictEqual(approvedCreateRes.status, 302);
        assert.ok(approvedCreateRes.headers.location.startsWith("/listings/"));

        const createdListing = await Listing.findOne({ where: { ownerId: hostUser.id } });
        assert.ok(createdListing);
        assert.strictEqual(createdListing.status, "PENDING");
        createdListingIds.push(createdListing.id);

        // Admin suspends host -> host blocked again
        await adminController.suspendHost(
            { params: { userId: hostUser.id }, body: { reason: "Policy check" }, user: superAdmin, flash: () => {} },
            mkMockRes()
        );
        await hostUser.reload();
        assert.strictEqual(hostUser.hostStatus, "SUSPENDED");
        const suspendedRes = await hostClient.request("/listings/new", {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(suspendedRes.status, 403);
    });

    await t.test("Password reset token validates, updates password, and invalidates token", async () => {
        const guestUser = await User.findOne({ where: { email: guestEmail } });
        const rawReset = crypto.randomBytes(32).toString("hex");
        const hashReset = crypto.createHash("sha256").update(rawReset).digest("hex");
        await guestUser.update({
            passwordResetTokenHash: hashReset,
            passwordResetExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
        });

        const client = createCookieJarClient(baseUrl);
        const resetPage = await client.request(`/reset-password/${rawReset}`);
        assert.strictEqual(resetPage.status, 200);

        const resetPost = await client.request(`/reset-password/${rawReset}`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                password: "NewStrongPassword99!",
                confirmPassword: "NewStrongPassword99!",
            }).toString(),
        });
        assert.strictEqual(resetPost.status, 302);
        assert.strictEqual(resetPost.headers.location, "/login");

        await guestUser.reload();
        assert.strictEqual(guestUser.passwordResetTokenHash, null);
        assert.strictEqual(await guestUser.validPassword("NewStrongPassword99!"), true);

        // Login with updated password succeeds and redirects guest to /listings
        const loginRes = await client.request("/login", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                email: guestEmail,
                password: "NewStrongPassword99!",
            }).toString(),
        });
        assert.strictEqual(loginRes.status, 302);
        assert.strictEqual(loginRes.headers.location, "/home");
    });

    await t.test("Existing 29 approved listings remain intact and untouched", async () => {
        const approvedCount = await Listing.count({ where: { status: "APPROVED" } });
        const totalCount = await Listing.count();
        assert.strictEqual(approvedCount, 29);
        assert.strictEqual(totalCount, 29 + createdListingIds.length);
    });
});
