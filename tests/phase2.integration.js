if (process.env.NODE_ENV !== "production") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });
}

const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("node:crypto");

const { app } = require("../index.js");
const { sequelize, User, Listing, Booking } = require("../models/db.js");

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
    async function request(path, { method = "GET", headers = {}, body = null } = {}) {
        const url = new URL(path, baseUrl);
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
    return { request };
}

test("Phase 2 Role-Based Layouts, Isolation & Shared Background Video", async (t) => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const suffix = crypto.randomBytes(4).toString("hex");
    const createdUserIds = [];
    const createdListingIds = [];
    const createdBookingIds = [];

    t.after(async () => {
        try {
            if (createdBookingIds.length) await Booking.destroy({ where: { id: createdBookingIds } });
            if (createdListingIds.length) await Listing.destroy({ where: { id: createdListingIds } });
            if (createdUserIds.length) await User.destroy({ where: { id: createdUserIds } });
        } finally {
            await new Promise((resolve) => server.close(resolve));
            await sequelize.close();
        }
    });

    await t.test("Shared travel background video component renders across all 4 required pages", async () => {
        const client = createClient(baseUrl);
        for (const path of ["/", "/login", "/home", "/listings"]) {
            const res = await client.request(path);
            assert.strictEqual(res.status, 200, `${path} must return 200`);
            assert.ok(res.text.includes("/videos/travel-map-bg.mp4"), `${path} missing shared MP4`);
            assert.ok(res.text.includes("/videos/travel-map-poster.jpg"), `${path} missing poster fallback`);
            assert.ok(res.text.includes("playsinline"), `${path} missing playsinline`);
        }

        const loginRes = await client.request("/login");
        assert.ok(!loginRes.text.includes("navbar-search-pill"), "/login must use auth layout without main navbar");
    });

    await t.test("Cross-role isolation & host-to-host private data protection", async () => {
        const guestClient = createClient(baseUrl);
        const hostAClient = createClient(baseUrl);
        const hostBClient = createClient(baseUrl);

        // Register Guest
        const gRes = await guestClient.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                username: `p2guest_${suffix}`,
                name: "P2 Guest",
                email: `p2guest_${suffix}@example.com`,
                password: "Password123!",
                role: "GUEST",
            }).toString(),
        });
        assert.strictEqual(gRes.status, 302);
        assert.strictEqual(gRes.headers.location, "/home");
        const guestUser = await User.findOne({ where: { email: `p2guest_${suffix}@example.com` } });
        createdUserIds.push(guestUser.id);

        // Register Host A & Host B
        await hostAClient.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                username: `p2hosta_${suffix}`,
                name: "P2 Host A",
                email: `p2hosta_${suffix}@example.com`,
                password: "Password123!",
                role: "HOST",
            }).toString(),
        });
        await hostBClient.request("/signup", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                username: `p2hostb_${suffix}`,
                name: "P2 Host B",
                email: `p2hostb_${suffix}@example.com`,
                password: "Password123!",
                role: "HOST",
            }).toString(),
        });
        const hostA = await User.findOne({ where: { email: `p2hosta_${suffix}@example.com` } });
        const hostB = await User.findOne({ where: { email: `p2hostb_${suffix}@example.com` } });
        createdUserIds.push(hostA.id, hostB.id);

        // Guest blocked from host and admin pages
        for (const restricted of ["/host/dashboard", "/host/listings", "/host/bookings", "/admin"]) {
            const r = await guestClient.request(restricted, { headers: { Accept: "application/json" } });
            assert.strictEqual(r.status, 403, `Guest must be blocked from ${restricted}`);
        }

        // Unapproved Host A blocked from host dashboard & listings
        for (const restricted of ["/host/dashboard", "/host/listings", "/host/bookings", "/listings/new"]) {
            const r = await hostAClient.request(restricted, { headers: { Accept: "application/json" } });
            assert.strictEqual(r.status, 403, `Pending host must be blocked from ${restricted}`);
        }

        // Approve Host A & Host B
        await hostA.update({ hostStatus: "APPROVED", isVerified: true });
        await hostB.update({ hostStatus: "APPROVED", isVerified: true });

        // Host A can access host layout portal
        const dashA = await hostAClient.request("/host/dashboard");
        assert.strictEqual(dashA.status, 200);
        assert.ok(dashA.text.includes("HOST PORTAL"));
        assert.ok(!dashA.text.includes("SUPER ADMIN"));

        // Host A blocked from Admin console
        const adminAttempt = await hostAClient.request("/admin", { headers: { Accept: "application/json" } });
        assert.strictEqual(adminAttempt.status, 403);

        // Create Listing A for Host A & Listing B for Host B + Booking on Host B
        const listingA = await Listing.create({
            title: `HostA Private Villa ${suffix}`,
            description: "Host A private listing description for phase 2 isolation tests.",
            price: 3000,
            location: "Goa",
            country: "India",
            ownerId: hostA.id,
            status: "APPROVED",
        });
        const listingB = await Listing.create({
            title: `HostB Secret Penthouse ${suffix}`,
            description: "Host B private listing description for phase 2 isolation tests.",
            price: 6000,
            location: "Mumbai",
            country: "India",
            ownerId: hostB.id,
            status: "APPROVED",
        });
        createdListingIds.push(listingA.id, listingB.id);

        const bookingB = await Booking.create({
            listingId: listingB.id,
            guestId: guestUser.id,
            checkIn: new Date(Date.now() + 86400000 * 3),
            checkOut: new Date(Date.now() + 86400000 * 5),
            totalNights: 2,
            guestCount: 2,
            basePrice: 12000,
            totalPrice: 12800,
            status: "confirmed",
            paymentStatus: "paid",
            transactionId: `TXN_P2_${suffix}`,
        });
        createdBookingIds.push(bookingB.id);

        // Host A can view own listing edit, CANNOT edit Host B's listing, CANNOT see Host B's booking confirmation or bookings list
        const editOwn = await hostAClient.request(`/listings/${listingA.id}/edit`);
        assert.strictEqual(editOwn.status, 200);
        assert.ok(editOwn.text.includes("HOST PORTAL"));

        const editOther = await hostAClient.request(`/listings/${listingB.id}/edit`, {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(editOther.status, 403);

        const hostABookings = await hostAClient.request("/host/bookings");
        assert.strictEqual(hostABookings.status, 200);
        assert.ok(!hostABookings.text.includes(listingB.title));

        const otherBookingConfirm = await hostAClient.request(`/bookings/${bookingB.id}/confirmation`, {
            headers: { Accept: "application/json" },
        });
        assert.strictEqual(otherBookingConfirm.status, 403);
    });
});
