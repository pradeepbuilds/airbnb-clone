const test = require("node:test");
const assert = require("node:assert");
const { validateUploadedFile, storageDriver } = require("../utils/objectStorage.js");

test("Phase 3 Avatar Validation & Storage Safety", async (t) => {
    await t.test("Accepts JPG, PNG, and WebP buffers within 5 MB", () => {
        const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const webp = Buffer.from("RIFF\x24\x00\x00\x00WEBP");

        assert.strictEqual(validateUploadedFile({ buffer: jpg, size: jpg.length }, { allowPdf: false }).ext, ".jpg");
        assert.strictEqual(validateUploadedFile({ buffer: png, size: png.length }, { allowPdf: false }).ext, ".png");
        assert.strictEqual(validateUploadedFile({ buffer: webp, size: webp.length }, { allowPdf: false }).ext, ".webp");
    });

    await t.test("Rejects PDF, SVG/HTML, and oversized (>5MB) avatar uploads", () => {
        const pdf = Buffer.from("%PDF-1.7\n");
        const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
        const pngOversized = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

        assert.throws(() => validateUploadedFile({ buffer: pdf, size: pdf.length }, { allowPdf: false }));
        assert.throws(() => validateUploadedFile({ buffer: svg, size: svg.length }, { allowPdf: false }));
        assert.throws(() =>
            validateUploadedFile({ buffer: pngOversized, size: 6 * 1024 * 1024 }, { allowPdf: false, maxBytes: 5 * 1024 * 1024 })
        );
    });

    await t.test("Storage driver rejects path traversal keys", () => {
        assert.throws(() => storageDriver._resolveSafePath("../../etc/passwd"));
    });
});
