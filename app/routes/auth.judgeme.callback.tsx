import { LoaderFunctionArgs } from "@remix-run/node";
import { completeJudgemeConnect } from "~/services/judgeme/judgemeConnection.server";

// Judge.me OAuth redirect (must match a callback URL added on the app in Judge.me's portal).
// This route takes priority over auth.$.tsx and must NOT call authenticate.admin: the merchant
// arrives here from Judge.me in a normal browser tab, not inside Shopify admin.

const page = (title: string, message: string, status = 200) =>
    new Response(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f6f6f7;color:#202223}
.box{background:#fff;border-radius:12px;padding:32px;max-width:440px;box-shadow:0 1px 3px rgba(0,0,0,.12);text-align:center}h1{font-size:20px;margin:0 0 12px}p{margin:0;line-height:1.5}</style>
</head><body><div class="box"><h1>${title}</h1><p>${message}</p></div></body></html>`,
        { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
    );

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const url = new URL(request.url);
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");

    if (error === "access_denied") {
        return page("Connection cancelled", "Judge.me wasn't connected. You can close this tab and connect again from CartKeeper Settings at any time.");
    }
    if (error) {
        console.warn(`[JUDGEME] callback returned error: ${error}`);
        return page("Connection failed", `Judge.me returned an error (${error.replace(/[^a-z_]/gi, "")}). Please try again from CartKeeper Settings.`, 400);
    }
    if (!code || !state) {
        return page("Connection failed", "The link from Judge.me is missing information. Please start again from CartKeeper Settings.", 400);
    }

    try {
        const result = await completeJudgemeConnect(state, code);
        if (result.success) {
            return page("Judge.me connected", "CartKeeper is now connected to Judge.me Email. You can close this tab and return to CartKeeper.");
        }
        return page("Connection failed", result.message ?? "Please try again from CartKeeper Settings.", 400);
    } catch (err) {
        console.error("[JUDGEME] callback failed", err);
        return page("Connection failed", "Something went wrong. Please try again from CartKeeper Settings.", 500);
    }
};
