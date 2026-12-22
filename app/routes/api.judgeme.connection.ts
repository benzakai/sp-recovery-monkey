import { ActionFunctionArgs, LoaderFunctionArgs, json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { isJudgemeConfigured } from "~/services/judgeme/judgemeApi.server";
import {
    createJudgemeAuthorizeUrl,
    disconnectJudgeme,
    getStoredJudgemeConnection,
} from "~/services/judgeme/judgemeConnection.server";

// GET: connection status for the Settings card (never returns the token)
export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { session } = await authenticate.admin(request);
    const connection = await getStoredJudgemeConnection(session.shop);
    return json({
        configured: isJudgemeConfigured(),
        status: connection?.status ?? "not_connected",
        connectedAt: connection?.connectedAt?.toDate ? connection.connectedAt.toDate().toISOString() : null,
    });
};

// POST { intent: "connect" | "disconnect" }
export const action = async ({ request }: ActionFunctionArgs) => {
    const { session } = await authenticate.admin(request);
    const { intent } = await request.json().catch(() => ({}));

    try {
        if (intent === "connect") {
            if (!isJudgemeConfigured()) return json({ success: false, message: "Judge.me is not configured on the server." }, { status: 500 });
            const authorizeUrl = await createJudgemeAuthorizeUrl(session.shop);
            return json({ success: true, authorizeUrl });
        }
        if (intent === "disconnect") {
            await disconnectJudgeme(session.shop);
            return json({ success: true });
        }
        return json({ success: false, message: "Unknown intent" }, { status: 400 });
    } catch (error) {
        console.error(`[JUDGEME] ${session.shop} ${intent} failed`, error);
        return json({ success: false, message: "Something went wrong" }, { status: 500 });
    }
};
