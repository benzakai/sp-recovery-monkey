import { ActionFunctionArgs, json } from "@remix-run/node";
import { createHmac, timingSafeEqual } from "crypto";
import { getJudgemeConfig } from "~/services/judgeme/judgemeApi.server";
import { firestore } from "~/utils/firestore.server";

// Judge.me Email lifecycle webhooks: connection.deleted / connection.disabled / connection.enabled.
// Signed with X-Judgeme-Hmac-Sha256 = base64 HMAC-SHA256 of the raw body, keyed with the client secret.
// Must answer 2xx within 5 seconds. They can arrive out of order, so only a newer created_at changes the status.

const STATUS_BY_TOPIC: Record<string, string> = {
    "connection.deleted": "revoked",
    "connection.disabled": "disabled",
    "connection.enabled": "connected",
};

function validSignature(rawBody: string, signature: string | null, secret: string) {
    if (!signature || !secret) return false;
    const expected = Buffer.from(createHmac("sha256", secret).update(rawBody, "utf8").digest("base64"));
    const received = Buffer.from(signature);
    return expected.length === received.length && timingSafeEqual(expected, received);
}

export const action = async ({ request }: ActionFunctionArgs) => {
    const rawBody = await request.text();
    const { clientSecret } = getJudgemeConfig();
    if (!validSignature(rawBody, request.headers.get("x-judgeme-hmac-sha256"), clientSecret)) {
        console.warn("[JUDGEME WEBHOOK] invalid signature");
        return json({ ok: false }, { status: 401 });
    }

    let payload: any;
    try {
        payload = JSON.parse(rawBody);
    } catch {
        return json({ ok: false }, { status: 400 });
    }

    const topic = payload?.topic;
    const shop = payload?.shop?.domain;
    if (payload?.test === true) {
        console.log(`[JUDGEME WEBHOOK] test ${topic} received for ${shop}, ignored`);
        return json({ ok: true });
    }

    const status = STATUS_BY_TOPIC[topic];
    if (!status || !shop) return json({ ok: true });

    try {
        const ref = firestore.collection("JudgemeConnections").doc(shop);
        const doc = await ref.get();
        if (!doc.exists) return json({ ok: true });

        const createdAt = new Date(payload?.created_at ?? Date.now());
        const last = doc.data()?.lastWebhookAt;
        const lastDate = last?.toDate ? last.toDate() : last ? new Date(last) : null;
        if (lastDate && createdAt <= lastDate) {
            console.log(`[JUDGEME WEBHOOK] ${shop} ${topic} older than the last one, ignored`);
            return json({ ok: true });
        }

        await ref.set({ status, lastWebhookAt: createdAt, updatedAt: new Date() }, { merge: true });
        console.log(`[JUDGEME WEBHOOK] ${shop} ${topic} -> ${status}`);
    } catch (error) {
        console.error(`[JUDGEME WEBHOOK] ${shop} ${topic} failed`, error);
        return json({ ok: false }, { status: 500 }); // let Judge.me retry
    }
    return json({ ok: true });
};
