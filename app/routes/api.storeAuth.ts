import { ActionFunctionArgs } from "@remix-run/node";
import prisma from "~/db.server";
import { getOfflineSession } from "~/services/getOfflineSession";

const API_SECRET = process.env.INTERNAL_API_SECRET;
const RENEW_BATCH_SIZE = 10;

// When the access token expires (ISO string), or null for old non-expiring tokens
function toExpiresAt(expires: Date | string | null | undefined) {
    return expires ? new Date(expires).toISOString() : null;
}

function isValidShopDomain(shop: string): boolean {
    const shopRegex = /^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/;
    return shopRegex.test(shop);
}

function jsonResponse(data: any, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json"
        }
    });
}

export const action = async ({ request }: ActionFunctionArgs) => {
    try {
        const authHeader = request.headers.get("authorization");

        const token = authHeader?.replace("Bearer ", "").trim();
        if (!token || token !== API_SECRET) {
            return jsonResponse({ success: false, message: "Unauthorized" }, 401);
        }

        const body = await request.json();
        const shop = body?.shop;

        if (!shop || typeof shop !== "string") {
            return jsonResponse({ success: false, message: "Missing 'shop' parameter" }, 400);
        }

        if (shop === "All") {
            const allSessions = await prisma.session.findMany();
            const allData: any[] = [];
            // renew expired tokens in small batches so the caller always gets valid tokens
            for (let i = 0; i < allSessions.length; i += RENEW_BATCH_SIZE) {
                const batch = allSessions.slice(i, i + RENEW_BATCH_SIZE);
                const renewed = await Promise.all(batch.map(async (sessionRow) => {
                    // leave out stores without a usable expiring token: their stored non-expiring
                    // token is rejected by Shopify and any call with it keeps the token alert active
                    const session = await getOfflineSession(sessionRow.shop);
                    if (!session) return null;
                    return {
                        shopID: session.shop,
                        accessToken: session.accessToken,
                        expiresAt: toExpiresAt(session.expires),
                    };
                }));
                allData.push(...renewed.filter(Boolean));
            }
            return jsonResponse({ success: true, data: allData }, 200);
        }

        if (!isValidShopDomain(shop)) {
            return jsonResponse({ success: false, message: "Invalid 'shop' parameter" }, 400);
        }

        // renews the access token if it has expired
        const data = await getOfflineSession(shop);

        if (!data) {
            return jsonResponse({ success: false, message: "No data found for the provided shop" }, 404);
        }

        const dataToSend = {
            shopID: data.shop,
            accessToken: data.accessToken,
            expiresAt: toExpiresAt(data.expires),
        };

        return jsonResponse({ success: true, data: dataToSend }, 200);
    } catch (error) {
        console.error("Error on welcome-page/cards-data:", error);
        return jsonResponse({ success: false, message: "Internal server error" }, 500);
    }
};
