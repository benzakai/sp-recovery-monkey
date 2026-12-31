import { ADVANCE_PLAN, ADVANCE_PLAN_YEARLY, PRO_PLAN, PRO_PLAN_YEARLY, STARTER_PLAN, STARTER_PLAN_YEARLY } from "~/shopify.server";
import fireStoreCreateService from "./fireStoreCreateService";

const PAID_PLANS = [STARTER_PLAN, PRO_PLAN, ADVANCE_PLAN, STARTER_PLAN_YEARLY, PRO_PLAN_YEARLY, ADVANCE_PLAN_YEARLY];
const TEST_STORES = ["nextgen-store-2.myshopify.com", "cartkeeper-dev-store.myshopify.com"];

// test stores only have test charges, which billing.check skips unless isTest is true
export const isTestStore = (shop: string) => TEST_STORES.includes(shop);

// Moves a store to the Free plan (Shopify App Store requirement 1.2.3: merchants can downgrade from the app).
// Cancels every active paid subscription first; the Shopify library cancels with prorate on by default, so Shopify
// credits the merchant for the unused part of the billing period. Free is saved only after the cancel succeeded,
// so a failed cancel never leaves a paying store marked as Free. A store with no paid subscription is just saved as Free.
export async function downgradeToFree(billing: any, shop: string) {
    const isTest = isTestStore(shop);
    const { appSubscriptions } = await billing.check({ plans: PAID_PLANS, isTest });
    for (const subscription of appSubscriptions ?? []) {
        await billing.cancel({ subscriptionId: subscription.id, isTest });
    }
    await fireStoreCreateService("subscriptions", shop, {
        storeId: shop,
        plan: "Free",
        status: "ACTIVE",
        startDate: new Date().toISOString(),
        endDate: "",
    }, {});
}
