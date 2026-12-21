import fireStoreFetchService from "./fireStoreFetchService";
import publishMessagePubSubService from "./publishMessagePubSubService";
import { Firestore } from "@google-cloud/firestore";
import { firestore } from "~/utils/firestore.server";

export default async function handleOrdersPaidWebhookService(payload: any, shop: string) {
    try {
        const checkoutRef = payload.checkout_id ?? payload.checkout_token;
        const getDoc = await findAbandonedCheckout(payload);
        console.log("before publishing to first sales topic for checkout:", checkoutRef, "store:", shop);
        if (getDoc != undefined) {
            console.log("publishing to first sales topic for checkout:", checkoutRef, "store:", shop);
            await publishMessagePubSubService("sales", JSON.stringify(payload));
        }

        const getCustomerOrders: any = await getAllCheckoutsOfCustomer(payload.customer.admin_graphql_api_id);
        if (getCustomerOrders?.success == true) {
            if (getCustomerOrders.data.length > 0) {
                console.log("publishing to second sales topic for checkout:", checkoutRef, "store:", shop);
                await publishMessagePubSubService("sales", JSON.stringify({
                    storeId: shop,
                    customerId: payload.customer.admin_graphql_api_id,
                    orders: getCustomerOrders.data
                }));
            } else {
                console.log("No Orders Found for Customer", payload.customer.admin_graphql_api_id)
            }
        }

    } catch (error) {
        console.log("handleOrdersPaidWebhookService error", error);
    }
}

// From API 2026-04, orders/* webhooks no longer carry checkout_id, only checkout_token.
// AbandonedCheckoutsData docs are keyed by checkout id, so fall back to a token lookup:
// the top-level checkoutToken (docs written after this change) or the token inside the
// stored checkout payload (older docs).
async function findAbandonedCheckout(payload: any) {
    if (payload?.checkout_id != null) {
        const byId = await fireStoreFetchService("AbandonedCheckoutsData", String(payload.checkout_id));
        if (byId != undefined) return byId;
    }

    const token = payload?.checkout_token;
    if (!token) return undefined;

    const collection = firestore.collection("AbandonedCheckoutsData");
    for (const field of ["checkoutToken", "payload.UpdateData.token"]) {
        const snapshot = await collection.where(field, "==", token).limit(1).get();
        if (!snapshot.empty) return snapshot.docs[0].data();
    }
    return undefined;
}

async function getAllCheckoutsOfCustomer(customerId: string) {
    const today = new Date();
    const twoDaysAgo = new Date(today.getTime() - (1000 * 60 * 60 * 48));

    try {
        if (!customerId) {
            // console.log("No customerId provided on getAllCheckoutsOfCustomer function");
            return { success: false, data: [] };
        }

        const firestoreDatabase = new Firestore();
        const getCollection = firestoreDatabase.collection("AbandonedCheckoutsData");

        const snapshot = await getCollection
            .where("customerId", "==", customerId)
            .where("createdAt", ">=", twoDaysAgo)
            .get();

        // console.log("getAllCheckoutsOfCustomer snapshot.size:", snapshot.size);

        const data = snapshot.docs.map((doc) => doc.data());
        return { success: true, data };
    } catch (error) {
        console.log("ERROR", error);
        return { success: false };
    }
}