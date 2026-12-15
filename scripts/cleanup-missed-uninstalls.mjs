/**
 * One-time cleanup for uninstalls that were never processed.
 *
 * Since the switch to expiring offline tokens, the app/uninstalled webhook failed inside
 * authenticate.webhook() (the token refresh fails because Shopify revokes the token on uninstall),
 * so the uninstall cleanup never ran. This script finds those shops and runs the same cleanup
 * the webhook handler does.
 *
 * Candidates: offline sessions that have a refresh token but whose access token has not been
 * renewed for more than --min-age-hours (default 24). Active shops renew constantly through webhooks.
 *
 * MODES (from the project root, where .env lives)
 *   node scripts/cleanup-missed-uninstalls.mjs                      # list candidates + Firestore state. No Shopify calls, no writes.
 *   node scripts/cleanup-missed-uninstalls.mjs --check              # also ask Shopify why each refresh fails. Writes only renewed tokens.
 *   node scripts/cleanup-missed-uninstalls.mjs --run --yes          # check + clean up the shops Shopify reports as revoked
 *   node scripts/cleanup-missed-uninstalls.mjs --shop x.myshopify.com --check
 *
 * --check / --run classify each shop by asking Shopify to refresh the token:
 *   renewed   refresh worked: the shop is fine. The new token is saved (the same thing the app does).
 *   revoked   Shopify rejects the refresh token: the app was uninstalled. Cleaned up with --run.
 *   frozen    the shop is unavailable/closed/not found: NOT cleaned up (the merchant did not uninstall).
 *   failed    network or 5xx error: NOT cleaned up, try again later.
 *
 * Cleanup for a revoked shop (same steps as the APP_UNINSTALLED webhook handler):
 *   AppUninstalledDate created (if missing), subscriptions + AppInstalledDate deleted,
 *   onboardingProgress.hideOnboarding = false, WhatsApp instance logged out + deleted
 *   (InstanceData removed only if deletion succeeds), session rows deleted.
 *   The "uninstall" Pub/Sub message is NOT sent: the webhook sends Shopify's full shop payload,
 *   which is not available here. Tell the client which shops were cleaned up instead.
 *
 * Needs SHOPIFY_API_KEY, SHOPIFY_API_SECRET, DATABASE_URL, Google credentials for Firestore,
 * and the Greener/legacy partner settings used by the app (GREENER_API_BASE_URL, GREENER_PARTNER_TOKEN,
 * PARTNER_API_URL, PARTNER_TOKEN). Tokens are never printed.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { Firestore } from "@google-cloud/firestore";

const args = process.argv.slice(2);
const getArg = (name) => {
    const index = args.indexOf(name);
    return index !== -1 ? args[index + 1] : undefined;
};
const hasFlag = (name) => args.includes(name);

const shopArg = getArg("--shop");
const minAgeHours = getArg("--min-age-hours") ? Number(getArg("--min-age-hours")) : 24;
const run = hasFlag("--run");
const check = run || hasFlag("--check");
const confirmed = hasFlag("--yes");

const CLIENT_ID = process.env.SHOPIFY_API_KEY;
const CLIENT_SECRET = process.env.SHOPIFY_API_SECRET;

function fail(message) {
    console.error(`ERROR: ${message}`);
    process.exit(1);
}

if (shopArg && !/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(shopArg)) fail(`Invalid shop domain: ${shopArg}`);
if (!Number.isFinite(minAgeHours) || minAgeHours < 1) fail("--min-age-hours must be a number of at least 1");
if (run && !confirmed) fail("--run needs --yes as confirmation");
if (check && (!CLIENT_ID || !CLIENT_SECRET)) fail("SHOPIFY_API_KEY and SHOPIFY_API_SECRET must be set");

const firestore = new Firestore();

async function docExists(collection, id) {
    const snap = await firestore.collection(collection).doc(id).get();
    return snap.exists ? snap.data() : null;
}

/** Asks Shopify to refresh the token and classifies the answer. */
async function probe(row) {
    let response;
    let text;
    try {
        response = await fetch(`https://${row.shop}/admin/oauth/access_token`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body: new URLSearchParams({
                client_id: CLIENT_ID,
                client_secret: CLIENT_SECRET,
                grant_type: "refresh_token",
                refresh_token: row.refreshToken,
            }),
        });
        text = await response.text();
    } catch (error) {
        return { status: "failed", reason: `network: ${error.message}` };
    }

    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const reason = `${response.status} ${(json?.error_description || json?.error || json?.errors || text || "").toString().slice(0, 120)}`;

    if (response.ok && json?.access_token) {
        return { status: "renewed", reason, data: json };
    }
    if (/unavailable shop|store is unavailable|not found/i.test(text) || response.status === 404 || response.status === 402 || response.status === 423) {
        return { status: "frozen", reason };
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) {
        return { status: "revoked", reason };
    }
    return { status: "failed", reason };
}

async function saveRenewedToken(prisma, row, data) {
    const now = Date.now();
    await prisma.session.updateMany({
        where: { id: row.id, refreshToken: row.refreshToken },
        data: {
            accessToken: data.access_token,
            expires: new Date(now + Number(data.expires_in) * 1000),
            ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
            ...(data.refresh_token_expires_in ? { refreshTokenExpires: new Date(now + Number(data.refresh_token_expires_in) * 1000) } : {}),
            ...(data.scope ? { scope: data.scope } : {}),
        },
    });
}

function providerConfig(provider) {
    if (provider === "greener") {
        const partnerApiUrl = process.env.GREENER_API_BASE_URL?.trim();
        const partnerToken = process.env.GREENER_PARTNER_TOKEN?.trim();
        if (!partnerApiUrl || !partnerToken) throw new Error("GREENER_API_BASE_URL / GREENER_PARTNER_TOKEN not set");
        return { partnerApiUrl, partnerToken };
    }
    return { partnerApiUrl: process.env.PARTNER_API_URL, partnerToken: process.env.PARTNER_TOKEN };
}

/** Same steps as the APP_UNINSTALLED handler in app/routes/webhooks.tsx. */
async function cleanUp(prisma, shop) {
    const done = [];

    if (!(await docExists("AppUninstalledDate", shop))) {
        await firestore.collection("AppUninstalledDate").doc(shop).set({
            appUninstalledDate: new Date().toISOString(),
            source: "cleanup-missed-uninstalls",
            note: "Uninstall webhook was missed; real uninstall date is earlier than this.",
        });
        done.push("AppUninstalledDate created");
    }

    await firestore.collection("subscriptions").doc(shop).delete();
    await firestore.collection("AppInstalledDate").doc(shop).delete();
    done.push("subscription + AppInstalledDate deleted");

    await firestore.collection("onboardingProgress").doc(shop).set({ hideOnboarding: false, updatedAt: new Date() }, { merge: true });
    done.push("onboarding reset");

    const instance = await docExists("InstanceData", shop);
    if (instance?.idInstance) {
        try {
            await fetch(`${instance.apiUrl}/waInstance${instance.idInstance}/logout/${instance.apiTokenInstance}`);
        } catch (error) {
            console.warn(`  ${shop}: instance logout failed: ${error.message}`);
        }
        let deleted = false;
        try {
            const { partnerApiUrl, partnerToken } = providerConfig(instance.provider ?? "legacy");
            const response = await fetch(`${partnerApiUrl}/partner/deleteInstanceAccount/${partnerToken}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ idInstance: instance.idInstance }),
            });
            deleted = response.ok;
        } catch (error) {
            console.warn(`  ${shop}: instance delete failed: ${error.message}`);
        }
        if (deleted) {
            await firestore.collection("InstanceData").doc(shop).delete();
            done.push(`WhatsApp instance ${instance.idInstance} deleted`);
        } else {
            done.push(`WhatsApp instance ${instance.idInstance} NOT deleted (check manually)`);
        }
    }

    const removed = await prisma.session.deleteMany({ where: { shop } });
    done.push(`${removed.count} session row(s) deleted`);
    return done;
}

async function main() {
    const prisma = new PrismaClient();
    try {
        const where = shopArg
            ? { shop: shopArg, isOnline: false }
            : { isOnline: false, refreshToken: { not: null }, expires: { lt: new Date(Date.now() - minAgeHours * 3600 * 1000) } };
        const rows = await prisma.session.findMany({ where, orderBy: { expires: "asc" } });

        console.log(`Mode: ${run ? "RUN (revoked shops will be cleaned up)" : check ? "CHECK (asks Shopify, saves only renewed tokens)" : "LIST (no Shopify calls, no writes)"}`);
        console.log(`Candidates: ${rows.length}${shopArg ? "" : ` (token not renewed for more than ${minAgeHours}h)`}\n`);

        const results = [];
        for (const row of rows) {
            const [uninstalled, subscription, instance] = await Promise.all([
                docExists("AppUninstalledDate", row.shop),
                docExists("subscriptions", row.shop),
                docExists("InstanceData", row.shop),
            ]);
            const state = `expires ${row.expires?.toISOString?.() ?? row.expires} | AppUninstalledDate: ${uninstalled ? "yes" : "no"} | subscription: ${subscription ? subscription.plan ?? "yes" : "no"} | WhatsApp instance: ${instance?.idInstance ?? "none"}`;

            if (!check) {
                console.log(`${row.shop}\n  ${state}`);
                continue;
            }
            if (!row.refreshToken) {
                console.log(`${row.shop}: skipped (no refresh token)\n  ${state}`);
                results.push({ shop: row.shop, status: "skipped" });
                continue;
            }

            const result = await probe(row);
            console.log(`${row.shop}: ${result.status} (${result.reason})\n  ${state}`);

            if (result.status === "renewed") {
                await saveRenewedToken(prisma, row, result.data);
                console.log("  new token saved");
            }
            if (result.status === "revoked" && run) {
                try {
                    const done = await cleanUp(prisma, row.shop);
                    done.forEach((d) => console.log(`  ${d}`));
                    result.status = "cleaned";
                } catch (error) {
                    console.log(`  CLEANUP FAILED: ${error.message}`);
                    result.status = "cleanup_failed";
                }
            }
            results.push({ shop: row.shop, status: result.status });
        }

        if (check) {
            const summary = results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
            console.log("\nSummary:", summary);
            if (!run && summary.revoked) console.log("Review the revoked shops above, then re-run with --run --yes to clean them up.");
        } else {
            console.log("\nList only. Add --check to ask Shopify why each refresh fails.");
        }
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((error) => {
    console.error("Cleanup script crashed:", error);
    process.exit(1);
});
