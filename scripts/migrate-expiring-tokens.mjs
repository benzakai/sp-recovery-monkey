/**
 * One-time migration: exchange stored NON-EXPIRING offline access tokens for EXPIRING token pairs.
 *
 * Follows "Option 2: Migrate all installations at once" from Shopify's guide:
 * https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens
 *
 * IMPORTANT
 * - Run this only AFTER the app code with `expiringOfflineAccessTokens: true` and the
 *   getOfflineSession() changes is live. Shopify permanently invalidates the old token on exchange.
 * - Dry run is the default. Nothing is sent to Shopify and nothing is written unless --run is passed.
 * - Tokens are never printed in full.
 *
 * USAGE (from the project root, where .env lives)
 *   node scripts/migrate-expiring-tokens.mjs --shop my-store.myshopify.com            # dry run, one store
 *   node scripts/migrate-expiring-tokens.mjs --shop my-store.myshopify.com --run      # migrate one store
 *   node scripts/migrate-expiring-tokens.mjs --all                                    # dry run, list all candidates
 *   node scripts/migrate-expiring-tokens.mjs --all --limit 50 --run --yes             # migrate the next 50 stores
 *   node scripts/migrate-expiring-tokens.mjs --all --run --yes                        # migrate all remaining stores
 *   node scripts/migrate-expiring-tokens.mjs --all --run --yes --delete-invalid       # also delete sessions whose old token Shopify rejects
 *
 * Needs SHOPIFY_API_KEY, SHOPIFY_API_SECRET and DATABASE_URL (read from .env or the shell).
 * Safe to re-run: stores that already have a refresh token are skipped.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const BATCH_SIZE = 5;
const PAUSE_BETWEEN_BATCHES_MS = 500;
const MAX_ATTEMPTS = 3;

const args = process.argv.slice(2);
const getArg = (name) => {
    const index = args.indexOf(name);
    return index !== -1 ? args[index + 1] : undefined;
};
const hasFlag = (name) => args.includes(name);

const shopArg = getArg("--shop");
const allStores = hasFlag("--all");
const limit = getArg("--limit") ? parseInt(getArg("--limit"), 10) : undefined;
const run = hasFlag("--run");
const confirmed = hasFlag("--yes");
const deleteInvalid = hasFlag("--delete-invalid");

const CLIENT_ID = process.env.SHOPIFY_API_KEY;
const CLIENT_SECRET = process.env.SHOPIFY_API_SECRET;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mask = (token) => (token ? `${token.slice(0, 12)}…` : "none");

function fail(message) {
    console.error(`ERROR: ${message}`);
    process.exit(1);
}

if (!shopArg && !allStores) fail("Pass --shop <store>.myshopify.com or --all");
if (shopArg && allStores) fail("Use either --shop or --all, not both");
if (shopArg && !/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(shopArg)) fail(`Invalid shop domain: ${shopArg}`);
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) fail("--limit must be a positive number");
if (run && allStores && !confirmed) fail("Migrating with --all needs --yes as confirmation");
if (run && (!CLIENT_ID || !CLIENT_SECRET)) fail("SHOPIFY_API_KEY and SHOPIFY_API_SECRET must be set to run the migration");

/**
 * Exchanges one non-expiring offline token for an expiring pair.
 * Repeating the same request within 7 days returns the same pair (per Shopify docs), so retries are safe.
 */
async function exchangeToken(shop, nonExpiringToken) {
    const body = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        subject_token: nonExpiringToken,
        subject_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
        requested_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
        expiring: "1",
    });

    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
                body,
            });
            const text = await response.text();
            let json;
            try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }

            if (response.ok && json.access_token && json.refresh_token) {
                return { ok: true, data: json };
            }
            // 4xx (except rate limiting) will not succeed on retry
            if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                return { ok: false, status: response.status, error: json.error || json.errors || json.raw || "unknown" };
            }
            lastError = { status: response.status, error: json.error || json.errors || json.raw || "unknown" };
        } catch (error) {
            lastError = { status: "network", error: error.message };
        }
        await sleep(1000 * attempt);
    }
    return { ok: false, ...lastError };
}

async function migrateStore(prisma, row) {
    const shop = row.shop;
    const result = await exchangeToken(shop, row.accessToken);

    if (!result.ok) {
        const invalidToken = result.error === "invalid_subject_token";
        if (invalidToken && deleteInvalid) {
            // Old token is dead (usually the store uninstalled). Removing the row means a fresh
            // token exchange happens the next time the merchant opens the app.
            await prisma.session.deleteMany({ where: { id: row.id, accessToken: row.accessToken, refreshToken: null } });
            return { shop, status: "invalid_deleted", error: result.error };
        }
        return { shop, status: invalidToken ? "invalid_token" : "failed", httpStatus: result.status, error: result.error };
    }

    const now = Date.now();
    const data = result.data;
    // Only update the row if it still holds the old token (protects against overwriting a newer session)
    const updated = await prisma.session.updateMany({
        where: { id: row.id, accessToken: row.accessToken, refreshToken: null },
        data: {
            accessToken: data.access_token,
            expires: new Date(now + Number(data.expires_in) * 1000),
            refreshToken: data.refresh_token,
            refreshTokenExpires: new Date(now + Number(data.refresh_token_expires_in) * 1000),
            ...(data.scope ? { scope: data.scope } : {}),
        },
    });

    if (updated.count !== 1) {
        return { shop, status: "skipped_row_changed", error: "Session row changed during migration; check this store manually" };
    }
    return { shop, status: "migrated", newToken: mask(data.access_token), expiresInSeconds: data.expires_in };
}

async function main() {
    const prisma = new PrismaClient();
    try {
        // Candidates: offline sessions that still hold a non-expiring token
        const where = {
            isOnline: false,
            refreshToken: null,
            expires: null,
            ...(shopArg ? { shop: shopArg } : {}),
        };
        const candidates = await prisma.session.findMany({ where, orderBy: { shop: "asc" }, ...(limit ? { take: limit } : {}) });
        const totalRemaining = await prisma.session.count({ where });

        console.log(`Mode: ${run ? "RUN (tokens will be exchanged)" : "DRY RUN (nothing is sent or written)"}`);
        console.log(`Stores with a non-expiring token${shopArg ? ` for ${shopArg}` : ""}: ${totalRemaining}`);
        console.log(`Stores in this run: ${candidates.length}${limit ? ` (limit ${limit})` : ""}`);

        if (shopArg && candidates.length === 0) {
            const existing = await prisma.session.findFirst({ where: { shop: shopArg, isOnline: false } });
            console.log(existing
                ? `Nothing to do: ${shopArg} already has an expiring token (expires ${existing.expires?.toISOString?.() ?? existing.expires}).`
                : `No offline session found for ${shopArg}.`);
            return;
        }

        if (!run) {
            for (const row of candidates) console.log(`  would migrate: ${row.shop}  (current token ${mask(row.accessToken)})`);
            console.log("\nDry run only. Add --run to migrate.");
            return;
        }

        const results = [];
        for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
            const batch = candidates.slice(i, i + BATCH_SIZE);
            const batchResults = await Promise.all(batch.map((row) => migrateStore(prisma, row).catch((error) => ({ shop: row.shop, status: "failed", error: error.message }))));
            for (const r of batchResults) {
                results.push(r);
                console.log(`[${results.length}/${candidates.length}] ${r.shop}: ${r.status}${r.error ? ` (${typeof r.error === "string" ? r.error : JSON.stringify(r.error)})` : ""}${r.newToken ? ` new token ${r.newToken}` : ""}`);
            }
            if (i + BATCH_SIZE < candidates.length) await sleep(PAUSE_BETWEEN_BATCHES_MS);
        }

        const summary = results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
        console.log("\nSummary:", summary);

        const invalid = results.filter((r) => r.status === "invalid_token");
        if (invalid.length) {
            console.log(`\n${invalid.length} store(s) have an old token Shopify no longer accepts (usually uninstalled):`);
            invalid.forEach((r) => console.log(`  ${r.shop}`));
            console.log("Review them, then re-run with --delete-invalid to remove those sessions.");
        }
        const failed = results.filter((r) => r.status === "failed" || r.status === "skipped_row_changed");
        if (failed.length) {
            console.log(`\n${failed.length} store(s) failed and can be retried by running the script again:`);
            failed.forEach((r) => console.log(`  ${r.shop}: ${typeof r.error === "string" ? r.error : JSON.stringify(r.error)}`));
        }
        const remaining = await prisma.session.count({ where: { isOnline: false, refreshToken: null, expires: null } });
        console.log(`\nStores still on a non-expiring token: ${remaining}`);
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((error) => {
    console.error("Migration script crashed:", error);
    process.exit(1);
});
