import { ActionFunctionArgs, json } from "@remix-run/node";
import { timingSafeEqual } from "crypto";
import { handleJudgemeWhatsappFailed } from "~/services/judgeme/judgemeEvents.server";

// Called by the client's WhatsApp messaging system when a recovery message permanently fails.
// POST /api/judgeme/whatsapp-failed
// Header: Authorization: Bearer <JUDGEME_WHATSAPP_FAILED_SECRET>
// Body:   { "storeId": "store.myshopify.com", "checkoutToken": "...", "reason": "optional text" }
// Sends the CartKeeper WhatsApp Failed event to Judge.me when the store has connected Judge.me.

const SHOP_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;

function authorized(request: Request) {
    const secret = process.env.JUDGEME_WHATSAPP_FAILED_SECRET || "";
    const header = request.headers.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!secret || !token) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
}

export const action = async ({ request }: ActionFunctionArgs) => {
    if (request.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, { status: 405 });
    if (!authorized(request)) return json({ ok: false, code: "unauthorized" }, { status: 401 });

    const body = await request.json().catch(() => null);
    const storeId = typeof body?.storeId === "string" ? body.storeId.trim() : "";
    const checkoutToken = typeof body?.checkoutToken === "string" ? body.checkoutToken.trim() : "";
    const reason = typeof body?.reason === "string" ? body.reason.slice(0, 500) : null;

    if (!SHOP_REGEX.test(storeId) || !checkoutToken) {
        return json({ ok: false, code: "validation_error", message: "storeId (myshopify domain) and checkoutToken are required" }, { status: 422 });
    }

    try {
        const result = await handleJudgemeWhatsappFailed(storeId, checkoutToken, reason);
        console.log(`[JUDGEME] ${storeId} whatsapp-failed request: ${result.code}`);
        // not_connected / checkout_not_found / no_email are answered 200: nothing to retry
        const status = result.code === "judgeme_error" ? 502 : 200;
        return json(result, { status });
    } catch (error) {
        console.error(`[JUDGEME] ${storeId} whatsapp-failed request failed`, error);
        return json({ ok: false, code: "server_error" }, { status: 500 });
    }
};
