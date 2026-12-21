import { ActionFunctionArgs, json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import fireStoreDeleteService from "~/services/fireStoreDeleteService";
import publishMessagePubSubService from "~/services/publishMessagePubSubService";

export const action = async ({ request }: ActionFunctionArgs) => {
    const { admin, session } = await authenticate.admin(request);
    const { url, id, token, isDeleteFromDB } = await request.json();
    // console.log("url, id, token, isDeleteFromDB", url, id, token, isDeleteFromDB);

    try {
        const logoutResponse = await fetch(`${url}/waInstance${id}/logout/${token}`)
        if (logoutResponse.ok) {
            const data = await logoutResponse.json()
            // console.log("logoutResponse data", data);

            // Tell the client's side that this store disconnected WhatsApp,
            // only when the provider confirms the logout happened.
            if (data?.isLogout !== true) {
                console.log(`[DISCONNECTING] ${session.shop} instance ${id} logout not confirmed, not publishing`);
                return json({ success: true });
            }
            let storeName: string | null = null;
            try {
                const shopResponse = await admin.graphql(`query { shop { name } }`);
                const shopData = await shopResponse.json();
                storeName = shopData?.data?.shop?.name ?? null;
            } catch (error) {
                console.error(`[DISCONNECTING] ${session.shop} could not fetch store name:`, error);
            }
            const disconnectingMessage = JSON.stringify({
                instanceId: id,
                storeId: session.shop,
                storeName,
            });
            const result = await publishMessagePubSubService("disconnecting", disconnectingMessage);
            console.log(`[DISCONNECTING] ${session.shop} instance ${id} publish ${result.success ? "ok" : "failed"}`);
        }
        // if (isDeleteFromDB) {
        //     const deletedDBData = await fireStoreDeleteService("InstanceData", session.shop);
        //     console.log("deletedDBData of instance", deletedDBData);
        // }
        return json({ success: true })

    } catch (error) {
        console.error("error on disconnectInstance:", error);
        return json({ error: error, message: 'error occurred on disconnectInstance' });
    }
};
