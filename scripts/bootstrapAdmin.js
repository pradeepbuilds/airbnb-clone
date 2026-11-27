if (process.env.NODE_ENV !== "test") {
    require("dotenv").config({ path: require("path").resolve(__dirname, "../.env"), quiet: true });
}

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { sequelize, User, Op } = require("../models/db.js");

function parseBootstrapArgs(argv = process.argv.slice(2), env = process.env) {
    const rawArgs = Array.isArray(argv) ? argv.map((arg) => String(arg || "").trim()) : [];
    const normalizedArgs = rawArgs.map((arg) => arg.replace(/[\u2013\u2014]/g, "--").toLowerCase());

    const interactiveFlags = new Set([
        "--set-password",
        "--set-password=true",
        "--set_password",
        "-set-password",
        "set-password",
        "--password",
        "-p",
    ]);

    const interactive =
        normalizedArgs.some((arg) => interactiveFlags.has(arg)) ||
        String((env && env.npm_config_set_password) || "").trim().toLowerCase() === "true";

    let inlinePassword = "";
    for (const arg of rawArgs) {
        const normalizedPrefix = arg.replace(/^[\u2013\u2014]/, "--");
        const match = normalizedPrefix.match(/^(--password|-p)=(.+)$/i);
        if (match) {
            inlinePassword = match[2];
            break;
        }
    }

    return { interactive, inlinePassword };
}

function createStdinLineReader(input = process.stdin) {
    let buffer = "";
    let ended = false;
    const lineQueue = [];
    const waiters = [];

    const flushWaiters = () => {
        while (waiters.length > 0 && (lineQueue.length > 0 || ended)) {
            const waiter = waiters.shift();
            if (lineQueue.length > 0) {
                waiter.resolve(lineQueue.shift());
            } else {
                waiter.reject(new Error("Password prompt cancelled or stdin closed before input completed."));
            }
        }
    };

    const onData = (chunk) => {
        buffer += chunk.toString("utf8");
        const parts = buffer.split(/\r?\n/);
        buffer = parts.pop() || "";
        for (const line of parts) {
            lineQueue.push(line);
        }
        flushWaiters();
    };

    const onEnd = () => {
        if (buffer.length > 0) {
            lineQueue.push(buffer.replace(/\r$/, ""));
            buffer = "";
        }
        ended = true;
        flushWaiters();
    };

    input.on("data", onData);
    input.once("end", onEnd);
    input.resume();

    return {
        nextLine() {
            if (lineQueue.length > 0) {
                return Promise.resolve(lineQueue.shift());
            }
            if (ended) {
                return Promise.reject(new Error("Password prompt cancelled or stdin closed before input completed."));
            }
            return new Promise((resolve, reject) => {
                waiters.push({ resolve, reject });
            });
        },
        close() {
            input.removeListener("data", onData);
            input.removeListener("end", onEnd);
            input.pause();
        },
    };
}

function stripAnsiKeepingPastedText(chunk) {
    return String(chunk || "")
        .replace(/\u001b\[200~/g, "")
        .replace(/\u001b\[201~/g, "")
        .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function readTwoHiddenLinesTTY(firstPrompt, confirmPrompt, input = process.stdin, output = process.stdout) {
    return new Promise((resolve, reject) => {
        const wasRaw = Boolean(input.isRaw);
        try {
            input.setRawMode(true);
        } catch (ttyErr) {
            reject(ttyErr);
            return;
        }
        input.resume();
        input.setEncoding("utf8");

        let step = 0;
        let done = false;
        const answers = ["", ""];
        let skipNextLf = false;

        output.write(firstPrompt);

        const cleanup = () => {
            input.removeListener("data", onData);
            try {
                input.setRawMode(wasRaw);
            } catch (_err) {
                // Ignore if terminal already detached
            }
            input.pause();
        };

        const finishStep = () => {
            output.write("\n");
            if (step === 0) {
                step = 1;
                output.write(confirmPrompt);
            } else {
                done = true;
                cleanup();
                resolve({ first: answers[0], confirm: answers[1] });
            }
        };

        const onData = (rawChunk) => {
            const cleaned = stripAnsiKeepingPastedText(rawChunk);
            for (const ch of cleaned) {
                if (done) return;
                if (ch === "\u0003") {
                    done = true;
                    cleanup();
                    output.write("\n");
                    reject(new Error("Password entry cancelled by user (Ctrl+C)."));
                    return;
                }
                if (ch === "\r") {
                    skipNextLf = true;
                    finishStep();
                    if (done) return;
                    continue;
                }
                if (ch === "\n") {
                    if (skipNextLf) {
                        skipNextLf = false;
                        continue;
                    }
                    finishStep();
                    if (done) return;
                    continue;
                }
                skipNextLf = false;

                if (ch === "\u0008" || ch === "\u007f") {
                    if (answers[step].length > 0) {
                        answers[step] = answers[step].slice(0, -1);
                        output.write("\b \b");
                    }
                    continue;
                }
                if (ch.charCodeAt(0) < 32) {
                    continue;
                }
                answers[step] += ch;
                output.write("*");
            }
        };

        input.on("data", onData);
    });
}

async function readPasswordConfirmation({ input = process.stdin, output = process.stdout } = {}) {
    const firstPrompt = "Enter Super Admin password (min 8 chars): ";
    const confirmPrompt = "Confirm Super Admin password: ";

    if (input.isTTY && typeof input.setRawMode === "function") {
        try {
            return await readTwoHiddenLinesTTY(firstPrompt, confirmPrompt, input, output);
        } catch (err) {
            if (err && /cancelled/i.test(err.message)) {
                throw err;
            }
            // Fall back to line reader if raw TTY mode is unsupported in the host terminal
        }
    }

    const reader = createStdinLineReader(input);
    try {
        output.write(`${firstPrompt}\n`);
        const first = await reader.nextLine();
        output.write(`${confirmPrompt}\n`);
        const confirm = await reader.nextLine();
        return { first, confirm };
    } finally {
        reader.close();
    }
}

async function ensureSuperAdmin(options = {}) {
    const email = (options.email || process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
    if (!email) {
        throw new Error("SUPER_ADMIN_EMAIL is not configured in environment.");
    }

    await sequelize.authenticate();

    const txResult = await sequelize.transaction(async (transaction) => {
        // Ensure no unauthorized account holds SUPER_ADMIN (case-insensitive email comparison)
        await User.update(
            { role: "GUEST", hostStatus: "NONE" },
            {
                where: {
                    role: "SUPER_ADMIN",
                    [Op.and]: [
                        sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), {
                            [Op.ne]: email,
                        }),
                    ],
                },
                transaction,
            }
        );

        let adminUser = await User.findOne({
            where: sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), email),
            transaction,
        });

        let created = false;
        let resetTokenPlain = null;
        let passwordToVerify = null;

        if (!adminUser) {
            const plainPassword = options.password || process.env.SUPER_ADMIN_INITIAL_PASSWORD || "";
            const randomTempPassword = plainPassword || crypto.randomBytes(32).toString("hex");
            const hashedPassword = await bcrypt.hash(randomTempPassword, 12);

            let resetHash = null;
            let resetExpires = null;
            if (!plainPassword) {
                resetTokenPlain = crypto.randomBytes(32).toString("hex");
                resetHash = crypto.createHash("sha256").update(resetTokenPlain).digest("hex");
                resetExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
            } else {
                passwordToVerify = plainPassword;
            }

            const baseUsername = email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "") || "superadmin";
            const existingUsername = await User.findOne({ where: { username: baseUsername }, transaction });
            const username = existingUsername ? `${baseUsername}_admin` : baseUsername;

            adminUser = await User.create(
                {
                    username,
                    email,
                    password: hashedPassword,
                    role: "SUPER_ADMIN",
                    hostStatus: "NONE",
                    accountStatus: "ACTIVE",
                    name: "Platform Super Admin",
                    isVerified: true,
                    avatar: null,
                    avatarUrl: null,
                    passwordResetTokenHash: resetHash,
                    passwordResetExpiresAt: resetExpires,
                },
                { transaction }
            );
            created = true;
        } else {
            const updates = {
                email,
                role: "SUPER_ADMIN",
                hostStatus: "NONE",
                accountStatus: "ACTIVE",
                isVerified: true,
            };
            if (options.password) {
                updates.password = await bcrypt.hash(options.password, 12);
                updates.passwordResetTokenHash = null;
                updates.passwordResetExpiresAt = null;
                passwordToVerify = options.password;
            }
            await adminUser.update(updates, { transaction });
        }

        return {
            id: adminUser.id,
            email: adminUser.email,
            username: adminUser.username,
            role: adminUser.role,
            created,
            passwordToVerify,
            hasPendingSetupReset: Boolean(resetTokenPlain),
        };
    });

    let passwordConfigured = false;
    if (txResult.passwordToVerify) {
        const persistedAdmin = await User.findByPk(txResult.id);
        if (!persistedAdmin || !(await persistedAdmin.validPassword(txResult.passwordToVerify))) {
            throw new Error("Persisted Super Admin password failed validPassword() verification.");
        }
        passwordConfigured = true;
    }

    return {
        id: txResult.id,
        email: txResult.email,
        username: txResult.username,
        role: txResult.role,
        created: txResult.created,
        passwordConfigured,
        hasPendingSetupReset: txResult.hasPendingSetupReset,
    };
}

if (require.main === module) {
    (async () => {
        try {
            const { interactive, inlinePassword } = parseBootstrapArgs(process.argv.slice(2), process.env);
            let password = inlinePassword || process.env.SUPER_ADMIN_INITIAL_PASSWORD || "";

            if (interactive && !inlinePassword) {
                const { first, confirm } = await readPasswordConfirmation();
                if (!first || first.length < 8) {
                    throw new Error("Password must be at least 8 characters.");
                }
                if (first !== confirm) {
                    throw new Error("Passwords do not match.");
                }
                password = first;
            } else if (inlinePassword && inlinePassword.length < 8) {
                throw new Error("Password must be at least 8 characters.");
            }

            const res = await ensureSuperAdmin({ password: password || undefined });
            console.log(
                `Super Admin verified: ${res.email} (id=${res.id}, created=${res.created}, role=${res.role}, passwordConfigured=${res.passwordConfigured})`
            );
            if (!res.passwordConfigured && res.hasPendingSetupReset) {
                console.log(
                    "Note: No initial password was provided. Run `node scripts/bootstrapAdmin.js --set-password` locally to set your private password."
                );
            }
            process.exitCode = 0;
        } catch (err) {
            console.error("Super Admin bootstrap error:", err.message);
            process.exitCode = 1;
        } finally {
            try {
                await sequelize.close();
            } catch (_closeErr) {
                // Ignore close error on early failure
            }
        }
    })();
}

module.exports = {
    ensureSuperAdmin,
    parseBootstrapArgs,
    createStdinLineReader,
    readTwoHiddenLinesTTY,
    readPasswordConfirmation,
};
