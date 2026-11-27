if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { app } = require("../index.js");
const { sequelize, User } = require("../models/db.js");
const { STORAGE_ROOT, storageDriver } = require("../utils/objectStorage.js");
const userController = require("../controllers/users.js");

function createClient(baseUrl) {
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
            const eq = pair.indexOf("=");
            if (eq > 0) {
                const name = pair.slice(0, eq).trim();
                const val = pair.slice(eq + 1).trim();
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
                    const buf = Buffer.concat(chunks);
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        text: buf.toString("utf8"),
                        buffer: buf,
                    });
                });
            });
            req.on("error", reject);
            if (body) req.write(body);
            req.end();
        });
    }
    return { request };
}

function buildMultipart(fieldName, filename, mimeType, dataBuffer, boundary) {
    return Buffer.concat([
        Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`
        ),
        dataBuffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
}

test("Phase 3 Profile Images Integration (Upload, Replace, Delete & Policies)", async (t) => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const suffix = crypto.randomBytes(4).toString("hex");
    const createdUserIds = [];
    const createdKeys = [];

    t.after(async () => {
        try {
            for (const key of createdKeys) {
                await storageDriver.deleteObject(key);
            }
            if (createdUserIds.length) {
                await User.destroy({ where: { id: createdUserIds } });
            }
        } finally {
            await new Promise((resolve) => server.close(resolve));
            await sequelize.close();
        }
    });

    await t.test("Unauthenticated requests to /profile/avatar are denied and private folders stay hidden", async () => {
        const anon = createClient(baseUrl);
        const postRes = await anon.request("/profile/avatar", {
            method: "POST",
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(postRes.status, 401);

        const delRes = await anon.request("/profile/avatar", {
            method: "DELETE",
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(delRes.status, 401);

        const privateFolderRes = await anon.request("/media/verifications/secret.png");
        assert.strictEqual(privateFolderRes.status, 404);
    });

    await t.test("Guest & Host can upload, replace, and remove avatars; default stays empty without fake photos", async () => {
        const guestClient = createClient(baseUrl);
        const guestEmail = `p3guest_${suffix}@example.com`;

        await guestClient.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                username: `p3guest_${suffix}`,
                name: "Phase 3 Guest",
                email: guestEmail,
                password: "Password123!",
                role: "GUEST",
            }).toString(),
        });

        const guestUser = await User.findOne({ where: { email: guestEmail } });
        assert.ok(guestUser);
        assert.strictEqual(guestUser.avatarUrl, null);
        createdUserIds.push(guestUser.id);

        // Profile page renders neutral placeholder and no fake human portrait
        const initialProfile = await guestClient.request("/profile");
        assert.strictEqual(initialProfile.status, 200);
        assert.ok(initialProfile.text.includes("No profile photo uploaded"));
        assert.ok(!initialProfile.text.includes("photo-1534528741775"));

        // Reject invalid file (PDF disguised as jpg)
        const boundary = `----P3Boundary${suffix}`;
        const badBody = buildMultipart("avatar", "evil.jpg", "image/jpeg", Buffer.from("%PDF-1.7\n"), boundary);
        const badRes = await guestClient.request("/profile/avatar", {
            method: "POST",
            headers: {
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                "Content-Length": badBody.length,
                Accept: "application/json",
            },
            body: badBody,
        });
        assert.strictEqual(badRes.status, 400);

        // Upload valid PNG avatar
        const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        const pngBody = buildMultipart("avatar", "avatar.png", "image/png", pngBuf, boundary);
        const upRes = await guestClient.request("/profile/avatar", {
            method: "POST",
            headers: {
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                "Content-Length": pngBody.length,
                Accept: "application/json",
            },
            body: pngBody,
        });
        assert.strictEqual(upRes.status, 200);

        await guestUser.reload();
        assert.ok(guestUser.avatarUrl && guestUser.avatarUrl.startsWith("/media/avatars/"));
        assert.ok(guestUser.avatarKey);
        const firstKey = guestUser.avatarKey;
        createdKeys.push(firstKey);
        const firstDiskPath = path.resolve(STORAGE_ROOT, firstKey);
        assert.strictEqual(fs.existsSync(firstDiskPath), true);

        // Media endpoint serves image with nosniff
        const mediaRes = await guestClient.request(guestUser.avatarUrl);
        assert.strictEqual(mediaRes.status, 200);
        assert.strictEqual(mediaRes.headers["x-content-type-options"], "nosniff");

        // Replace avatar with JPEG -> old file must be deleted from storage
        const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
        const jpgBody = buildMultipart("avatar", "avatar2.jpg", "image/jpeg", jpgBuf, boundary);
        const repRes = await guestClient.request("/profile/avatar", {
            method: "POST",
            headers: {
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                "Content-Length": jpgBody.length,
                Accept: "application/json",
            },
            body: jpgBody,
        });
        assert.strictEqual(repRes.status, 200);

        await guestUser.reload();
        const secondKey = guestUser.avatarKey;
        assert.notStrictEqual(secondKey, firstKey);
        createdKeys.push(secondKey);
        assert.strictEqual(fs.existsSync(firstDiskPath), false, "Old avatar must be removed on replacement");
        assert.strictEqual(fs.existsSync(path.resolve(STORAGE_ROOT, secondKey)), true);

        // Remove avatar -> DB cleared to null and file removed from disk
        const delRes = await guestClient.request("/profile/avatar", {
            method: "DELETE",
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(delRes.status, 200);

        await guestUser.reload();
        assert.strictEqual(guestUser.avatarUrl, null);
        assert.strictEqual(guestUser.avatarKey, null);
        assert.strictEqual(fs.existsSync(path.resolve(STORAGE_ROOT, secondKey)), false);
    });

    await t.test("Super Admin uploadAvatar and deleteAvatar work cleanly and restore empty state", async () => {
        const superAdmin = await User.findOne({ where: { role: "SUPER_ADMIN" } });
        assert.ok(superAdmin);

        const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        let jsonOut = null;
        const mockRes = {
            status() {
                return this;
            },
            json(payload) {
                jsonOut = payload;
                return this;
            },
            redirect() {},
        };

        await userController.uploadAvatar(
            {
                user: superAdmin,
                file: { buffer: pngBuf, size: pngBuf.length, originalname: "admin.png" },
                headers: { accept: "application/json" },
                flash: () => {},
            },
            mockRes
        );
        assert.ok(jsonOut && jsonOut.avatarUrl);
        await superAdmin.reload();
        const adminKey = superAdmin.avatarKey;
        createdKeys.push(adminKey);
        assert.strictEqual(fs.existsSync(path.resolve(STORAGE_ROOT, adminKey)), true);

        await userController.deleteAvatar(
            {
                user: superAdmin,
                headers: { accept: "application/json" },
                flash: () => {},
            },
            mockRes
        );
        await superAdmin.reload();
        assert.strictEqual(superAdmin.avatarUrl, null);
        assert.strictEqual(fs.existsSync(path.resolve(STORAGE_ROOT, adminKey)), false);
    });
});
