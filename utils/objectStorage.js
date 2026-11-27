const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const STORAGE_ROOT = path.resolve(__dirname, "../storage");
const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_DOC_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
]);

const MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
};

function detectMimeFromMagicBytes(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return "image/jpeg";
    }
    // PNG: 89 50 4E 47
    if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
    ) {
        return "image/png";
    }
    // WEBP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    // PDF: %PDF
    if (buffer.subarray(0, 4).toString("ascii") === "%PDF") {
        return "application/pdf";
    }
    return null;
}

function validateUploadedFile(file, { allowPdf = false, maxBytes = 5 * 1024 * 1024 } = {}) {
    if (!file || !Buffer.isBuffer(file.buffer)) {
        throw new Error("Invalid or empty file upload.");
    }
    if (file.size > maxBytes || file.buffer.length > maxBytes) {
        throw new Error(`File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }

    const detectedMime = detectMimeFromMagicBytes(file.buffer);
    const allowedSet = allowPdf ? ALLOWED_DOC_MIME_TYPES : ALLOWED_IMAGE_MIME_TYPES;

    if (!detectedMime || !allowedSet.has(detectedMime)) {
        throw new Error(
            allowPdf
                ? "Unsupported file format. Allowed formats: JPG, PNG, WebP, PDF."
                : "Unsupported image format. Allowed formats: JPG, PNG, WebP."
        );
    }

    return {
        detectedMime,
        ext: MIME_TO_EXT[detectedMime] || ".bin",
    };
}

class LocalDiskStorageDriver {
    constructor(rootDir = STORAGE_ROOT) {
        this.name = "local";
        this.rootDir = rootDir;
    }

    _resolveSafePath(key) {
        const raw = String(key || "");
        if (!raw || raw.includes("..") || raw.includes("\0") || path.isAbsolute(raw)) {
            throw new Error("Invalid storage key path.");
        }
        const fullPath = path.resolve(this.rootDir, raw);
        if (!fullPath.startsWith(this.rootDir + path.sep)) {
            throw new Error("Invalid storage key path.");
        }
        return fullPath;
    }

    async putObject({ folder, buffer, ext, isPublic }) {
        const safeFolder = String(folder || "misc").replace(/[^a-zA-Z0-9_-]/g, "");
        const filename = `${crypto.randomUUID()}${ext}`;
        const key = `${safeFolder}/${filename}`;
        const destPath = this._resolveSafePath(key);

        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        await fs.promises.writeFile(destPath, buffer);

        return {
            key,
            provider: this.name,
            publicUrl: isPublic ? `/media/${safeFolder}/${filename}` : null,
        };
    }

    async getObjectStream(key) {
        const targetPath = this._resolveSafePath(key);
        if (!fs.existsSync(targetPath)) {
            return null;
        }
        return fs.createReadStream(targetPath);
    }

    async deleteObject(key) {
        if (!key) return;
        try {
            const targetPath = this._resolveSafePath(key);
            if (fs.existsSync(targetPath)) {
                await fs.promises.unlink(targetPath);
            }
        } catch (err) {
            // Ignore missing file on cleanup
        }
    }
}

function getStorageDriver() {
    const driverName = (process.env.STORAGE_DRIVER || "local").toLowerCase();
    // Modular extension point: add S3 / R2 / Cloudinary adapters here without changing callers.
    if (driverName === "local") {
        return new LocalDiskStorageDriver();
    }
    return new LocalDiskStorageDriver();
}

const storageDriver = getStorageDriver();

module.exports = {
    STORAGE_ROOT,
    ALLOWED_IMAGE_MIME_TYPES,
    ALLOWED_DOC_MIME_TYPES,
    detectMimeFromMagicBytes,
    validateUploadedFile,
    storageDriver,
};
