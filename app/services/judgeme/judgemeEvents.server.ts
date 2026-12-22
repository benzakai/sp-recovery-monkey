import { firestore } from "~/utils/firestore.server";
import { getOfflineSession } from "~/services/getOfflineSession";
import { postJudgemeEvent, postJudgemeSubscriber } from "./judgemeApi.server";
import { getActiveJudgemeToken, markJudgemeTokenRejected } from "./judgemeConnection.server";
import { JUDGEME_EVENTS } from "./judgemeEventDefinitions";

// Abandoned checkouts waiting for the Cart Not Recovered check.
// JudgemePendingNotRecovered/{shop}__{checkoutToken}: { shop, checkoutToken, email, details, dueAt, createdAt }
// The doc is deleted once it is handled, so the cron only needs a single-field query on dueAt.
const PENDING_NOT_RECOVERED = "JudgemePendingNotRecovered";
const DUE_BATCH_SIZE = 50;

// Client: 48 hours after abandonment, kept configurable (JUDGEME_NOT_RECOVERED_HOURS in .env)
export function getNotRecoveredHours() {
    const hours = Number(process.env.JUDGEME_NOT_RECOVERED_HOURS);
    return Number.isFinite(hours) && hours > 0 ? hours : 48;
}

const blankToNull = (value: any) => (value === undefined || value === null || String(value).trim() === "" ? null : value);

// Judge.me details from the Shopify checkout payload (checkoutUpdateData.UpdateData)
export function buildCheckoutDetails(checkout: any) {
    const lineItems = Array.isArray(checkout?.line_items) ? checkout.line_items : [];
    return {
        first_name: blankToNull(checkout?.customer?.first_name ?? checkout?.billing_address?.first_name ?? checkout?.shipping_address?.first_name),
        checkout_url: blankToNull(checkout?.abandoned_checkout_url),
        total_price: String(checkout?.total_price ?? "0"),
        currency: String(checkout?.presentment_currency ?? checkout?.currency ?? ""),
        line_items: lineItems.map((item: any) => ({
            title: item?.title ?? item?.presentment_title ?? null,
            variant_title: item?.variant_title ?? item?.presentment_variant_title ?? null,
            quantity: item?.quantity ?? null,
            price: item?.price ?? null,
            image_url: item?.image_url ?? null,
        })),
        abandoned_at: blankToNull(checkout?.updated_at ?? checkout?.created_at),
    };
}

const checkoutEmail = (checkout: any) => blankToNull(checkout?.email ?? checkout?.customer?.email);

// Sends one event. Returns Judge.me's status (accepted, no_contact, duplicate, no_flow, cannot_receive) or null on error.
async function sendEvent(shop: string, token: string, event: string, email: string, id: string, details: any) {
    try {
        const result = await postJudgemeEvent(token, { event, email, id, details });
        if (result.status === 401) {
            await markJudgemeTokenRejected(shop);
            return null;
        }
        if (!result.ok) {
            console.error(`[JUDGEME] ${shop} ${event} refused: HTTP ${result.status}`, JSON.stringify(result.data?.error ?? null));
            return null;
        }
        console.log(`[JUDGEME] ${shop} ${event} id ${id} status ${result.data?.status}`);
        return result.data?.status ?? null;
    } catch (error) {
        console.error(`[JUDGEME] ${shop} ${event} request failed`, error);
        return null;
    }
}

// Judge.me events never create contacts. A shopper is added only when they accepted email marketing at checkout.
async function addConsentedSubscriber(shop: string, token: string, checkout: any, email: string) {
    if (checkout?.buyer_accepts_marketing !== true) return;
    try {
        const result = await postJudgemeSubscriber(token, {
            email,
            ...(blankToNull(checkout?.customer?.first_name) ? { first_name: checkout.customer.first_name } : {}),
            ...(blankToNull(checkout?.customer?.last_name) ? { last_name: checkout.customer.last_name } : {}),
            consent: {
                consented_at: new Date(checkout?.updated_at ?? checkout?.created_at ?? Date.now()).toISOString(),
                source: "CartKeeper checkout",
            },
        });
        if (result.status === 401) return markJudgemeTokenRejected(shop);
        if (!result.ok) console.error(`[JUDGEME] ${shop} add subscriber refused: HTTP ${result.status}`, JSON.stringify(result.data?.error ?? null));
    } catch (error) {
        console.error(`[JUDGEME] ${shop} add subscriber failed`, error);
    }
}

// Called by the main cron when a checkout is found abandoned (sendDataFromWebhooks -> handleOldCheckout).
// Does nothing for stores that haven't connected Judge.me.
export async function handleJudgemeAbandonedCheckout(shop: string, checkout: any) {
    try {
        const token = await getActiveJudgemeToken(shop);
        if (!token) return;

        const email = checkoutEmail(checkout);
        const checkoutToken = blankToNull(checkout?.token);
        if (!email || !checkoutToken) {
            console.log(`[JUDGEME] ${shop} abandoned checkout skipped: ${!email ? "no email" : "no checkout token"}`);
            return;
        }

        const details = buildCheckoutDetails(checkout);
        await addConsentedSubscriber(shop, token, checkout, email);
        await sendEvent(shop, token, JUDGEME_EVENTS.abandonedCheckout, email, `abandoned_${checkoutToken}`, details);

        const abandonedAt = new Date(checkout?.updated_at ?? checkout?.created_at ?? Date.now());
        const dueAt = new Date(abandonedAt.getTime() + getNotRecoveredHours() * 60 * 60 * 1000);
        await firestore.collection(PENDING_NOT_RECOVERED).doc(`${shop}__${checkoutToken}`).set({
            shop, checkoutToken, email, details, dueAt, createdAt: new Date(),
        });
    } catch (error) {
        console.error(`[JUDGEME] ${shop} abandoned checkout handling failed`, error);
    }
}

// Has an order been placed from this checkout? null when Shopify couldn't be asked.
async function hasOrderForCheckout(shop: string, checkoutToken: string): Promise<boolean | null> {
    const session = await getOfflineSession(shop);
    if (!session?.accessToken) return null;
    const response = await fetch(`https://${shop}/admin/api/2026-04/graphql.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
        body: JSON.stringify({
            query: `query ($q: String!) { orders(first: 1, query: $q) { nodes { id } } }`,
            variables: { q: `checkout_token:${checkoutToken}` },
        }),
    });
    if (!response.ok) return null;
    const json = await response.json();
    if (json?.errors) {
        console.error(`[JUDGEME] ${shop} order lookup error`, JSON.stringify(json.errors));
        return null;
    }
    return (json?.data?.orders?.nodes?.length ?? 0) > 0;
}

// Runs from the main cron (api.cron.execute): sends Cart Not Recovered for checkouts past the recovery period with no order.
export async function processJudgemeNotRecovered() {
    try {
        const snapshot = await firestore.collection(PENDING_NOT_RECOVERED)
            .where("dueAt", "<=", new Date())
            .limit(DUE_BATCH_SIZE)
            .get();
        if (snapshot.empty) return;

        for (const doc of snapshot.docs) {
            const { shop, checkoutToken, email, details } = doc.data() as any;
            try {
                const token = await getActiveJudgemeToken(shop);
                if (!token) {
                    await doc.ref.delete(); // store disconnected Judge.me since
                    continue;
                }
                const ordered = await hasOrderForCheckout(shop, checkoutToken);
                if (ordered === null) {
                    console.warn(`[JUDGEME] ${shop} not-recovered check postponed: order lookup failed`);
                    continue; // try again on the next cron run
                }
                if (!ordered) {
                    await sendEvent(shop, token, JUDGEME_EVENTS.cartNotRecovered, email, `not_recovered_${checkoutToken}`, details);
                } else {
                    console.log(`[JUDGEME] ${shop} checkout recovered, no Cart Not Recovered event`);
                }
                await doc.ref.delete();
            } catch (error) {
                console.error(`[JUDGEME] ${shop} not-recovered processing failed`, error);
            }
        }
    } catch (error) {
        console.error(`[JUDGEME] not-recovered cron failed`, error);
    }
}

// Called by the WhatsApp Failed endpoint (api.judgeme.whatsapp-failed).
export async function handleJudgemeWhatsappFailed(shop: string, checkoutToken: string, reason: string | null) {
    const token = await getActiveJudgemeToken(shop);
    if (!token) return { ok: false, code: "not_connected" };

    // AbandonedCheckoutsData holds the checkout payload saved when the checkout was found abandoned
    const snapshot = await firestore.collection("AbandonedCheckoutsData").where("checkoutToken", "==", checkoutToken).limit(5).get();
    const record = snapshot.docs.map((d) => d.data()).find((d: any) => d?.storeId === shop);
    const checkout = record?.payload?.UpdateData;
    if (!checkout) return { ok: false, code: "checkout_not_found" };

    const email = checkoutEmail(checkout);
    if (!email) return { ok: false, code: "no_email" };

    const status = await sendEvent(shop, token, JUDGEME_EVENTS.whatsappFailed, email, `whatsapp_failed_${checkoutToken}`, {
        ...buildCheckoutDetails(checkout),
        failure_reason: blankToNull(reason),
    });
    return status ? { ok: true, code: status } : { ok: false, code: "judgeme_error" };
}
