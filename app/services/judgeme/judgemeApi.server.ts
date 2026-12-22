// Judge.me Email App API client.
// Docs: https://emails.judge.me/docs/app/v1 (OpenAPI: https://api.emails.judge.me/api/app/v1/openapi.json)
// Never log access tokens, the client secret or shopper emails from this file.

export const JUDGEME_AUTHORIZE_URL = "https://api.emails.judge.me/oauth/authorize";
export const JUDGEME_TOKEN_URL = "https://api.emails.judge.me/oauth/token";
export const JUDGEME_API_BASE = "https://api.emails.judge.me/api/app/v1";

// write_events: declare and send events; write_subscribers: add shoppers who agreed to email marketing.
// "basic" is NOT requested: every token holds it anyway, and Judge.me answers error=invalid_scope
// when it is included (tested 2026-12-22, although the docs' example lists it).
export const JUDGEME_SCOPES = "write_events write_subscribers";

export function getJudgemeConfig() {
    return {
        clientId: process.env.JUDGEME_CLIENT_ID || "",
        clientSecret: process.env.JUDGEME_CLIENT_SECRET || "",
        redirectUri: process.env.JUDGEME_REDIRECT_URI || "",
        appUrl: (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, ""),
    };
}

export function isJudgemeConfigured() {
    const { clientId, clientSecret, redirectUri } = getJudgemeConfig();
    return !!(clientId && clientSecret && redirectUri);
}

export type JudgemeResult = { ok: boolean; status: number; data: any };

export async function exchangeJudgemeCode(code: string, codeVerifier: string): Promise<JudgemeResult> {
    const { clientId, clientSecret, redirectUri } = getJudgemeConfig();
    const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
    });
    const response = await fetch(JUDGEME_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body,
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
}

async function judgemeRequest(method: string, path: string, accessToken: string, body?: any): Promise<JudgemeResult> {
    const response = await fetch(`${JUDGEME_API_BASE}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
}

export const getJudgemeConnection = (token: string) => judgemeRequest("GET", "/connection", token);
export const deleteJudgemeConnection = (token: string) => judgemeRequest("DELETE", "/connection", token);
export const putJudgemeEventDefinitions = (token: string, events: any[]) => judgemeRequest("PUT", "/event_definitions", token, { events });
export const putJudgemeWebhooks = (token: string, webhooks: { topic: string; url: string }[]) => judgemeRequest("PUT", "/webhooks", token, { webhooks });
export const postJudgemeEvent = (token: string, event: { event: string; email: string; id: string; details?: any }) => judgemeRequest("POST", "/events", token, event);
export const postJudgemeSubscriber = (token: string, subscriber: any) => judgemeRequest("POST", "/subscribers", token, subscriber);
