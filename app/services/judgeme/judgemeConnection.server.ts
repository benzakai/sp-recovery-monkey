import { createHash, randomBytes } from "crypto";
import { firestore } from "~/utils/firestore.server";
import {
    JUDGEME_AUTHORIZE_URL,
    JUDGEME_SCOPES,
    deleteJudgemeConnection,
    exchangeJudgemeCode,
    getJudgemeConfig,
    getJudgemeConnection,
    putJudgemeEventDefinitions,
    putJudgemeWebhooks,
} from "./judgemeApi.server";
import { JUDGEME_EVENT_DEFINITIONS } from "./judgemeEventDefinitions";

// JudgemeConnections/{shop}: { shop, accessToken, scope, status, judgemeShop, connectedAt, updatedAt, lastWebhookAt }
// status: "connected" | "disabled" (merchant disabled it in Judge.me) | "revoked" (token answers 401)
const CONNECTIONS = "JudgemeConnections";
// JudgemeOAuthStates/{state}: { shop, codeVerifier, createdAt } - one per connect attempt, deleted when used
const OAUTH_STATES = "JudgemeOAuthStates";
// Judge.me gives the merchant 15 minutes to approve, then 10 minutes to exchange the code
const STATE_MAX_AGE_MS = 30 * 60 * 1000;

const base64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function getStoredJudgemeConnection(shop: string) {
    const doc = await firestore.collection(CONNECTIONS).doc(shop).get();
    return doc.exists ? (doc.data() as any) : null;
}

// The token to use for sending, or null when the store isn't connected and active
export async function getActiveJudgemeToken(shop: string): Promise<string | null> {
    const connection = await getStoredJudgemeConnection(shop);
    return connection?.status === "connected" && connection?.accessToken ? connection.accessToken : null;
}

export async function setJudgemeConnectionStatus(shop: string, status: string, extra: Record<string, any> = {}) {
    await firestore.collection(CONNECTIONS).doc(shop).set({ status, updatedAt: new Date(), ...extra }, { merge: true });
}

// Called when any Judge.me call answers 401: the merchant deleted or disabled the connection
export async function markJudgemeTokenRejected(shop: string) {
    console.warn(`[JUDGEME] ${shop} token rejected (401), marking connection revoked`);
    await setJudgemeConnectionStatus(shop, "revoked");
}

export async function createJudgemeAuthorizeUrl(shop: string) {
    const { clientId, redirectUri } = getJudgemeConfig();
    const state = base64url(randomBytes(24));
    const codeVerifier = base64url(randomBytes(48));
    const codeChallenge = base64url(createHash("sha256").update(codeVerifier).digest());

    await firestore.collection(OAUTH_STATES).doc(state).set({ shop, codeVerifier, createdAt: new Date() });

    const url = new URL(JUDGEME_AUTHORIZE_URL);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", JUDGEME_SCOPES);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
}

// OAuth callback: check the state, exchange the code, save the token, declare events, register webhooks
export async function completeJudgemeConnect(state: string, code: string): Promise<{ success: boolean; shop?: string; message?: string }> {
    const stateRef = firestore.collection(OAUTH_STATES).doc(state);
    const stateDoc = await stateRef.get();
    if (!stateDoc.exists) return { success: false, message: "This connect link is invalid or was already used." };

    const { shop, codeVerifier, createdAt } = stateDoc.data() as any;
    await stateRef.delete(); // single use
    const created = createdAt?.toDate ? createdAt.toDate() : new Date(createdAt);
    if (Date.now() - created.getTime() > STATE_MAX_AGE_MS) {
        return { success: false, shop, message: "This connect link expired. Please start again from CartKeeper." };
    }

    const tokenResult = await exchangeJudgemeCode(code, codeVerifier);
    if (!tokenResult.ok || !tokenResult.data?.access_token) {
        console.error(`[JUDGEME] ${shop} code exchange failed: HTTP ${tokenResult.status} ${tokenResult.data?.error?.code ?? tokenResult.data?.error ?? ""}`);
        return { success: false, shop, message: "Judge.me didn't accept the connection. Please try again." };
    }
    const accessToken: string = tokenResult.data.access_token;

    const connectionInfo = await getJudgemeConnection(accessToken);
    await firestore.collection(CONNECTIONS).doc(shop).set({
        shop,
        accessToken,
        scope: tokenResult.data.scope ?? null,
        status: "connected",
        judgemeShop: connectionInfo.ok ? (connectionInfo.data?.shop ?? null) : null,
        connectedAt: new Date(),
        updatedAt: new Date(),
    });
    console.log(`[JUDGEME] ${shop} connected`);

    const definitions = await putJudgemeEventDefinitions(accessToken, JUDGEME_EVENT_DEFINITIONS);
    if (!definitions.ok) {
        console.error(`[JUDGEME] ${shop} event definitions failed: HTTP ${definitions.status}`, JSON.stringify(definitions.data?.error ?? null));
    }

    const { appUrl } = getJudgemeConfig();
    const webhookUrl = `${appUrl}/api/judgeme/webhooks`;
    const webhooks = await putJudgemeWebhooks(accessToken, [
        { topic: "connection.deleted", url: webhookUrl },
        { topic: "connection.disabled", url: webhookUrl },
        { topic: "connection.enabled", url: webhookUrl },
    ]);
    if (!webhooks.ok) {
        console.error(`[JUDGEME] ${shop} webhook registration failed: HTTP ${webhooks.status}`, JSON.stringify(webhooks.data?.error ?? null));
    }

    if (!definitions.ok) {
        return { success: false, shop, message: "Connected, but the CartKeeper events couldn't be added in Judge.me. Please disconnect and connect again." };
    }
    return { success: true, shop };
}

// Merchant clicked Disconnect in CartKeeper, or uninstalled CartKeeper
export async function disconnectJudgeme(shop: string) {
    const connection = await getStoredJudgemeConnection(shop);
    if (!connection) return { success: true };
    if (connection.accessToken) {
        try {
            const result = await deleteJudgemeConnection(connection.accessToken);
            console.log(`[JUDGEME] ${shop} disconnect call: HTTP ${result.status}`);
        } catch (error) {
            console.error(`[JUDGEME] ${shop} disconnect call failed`, error);
        }
    }
    await firestore.collection(CONNECTIONS).doc(shop).delete();
    console.log(`[JUDGEME] ${shop} connection removed`);
    return { success: true };
}
