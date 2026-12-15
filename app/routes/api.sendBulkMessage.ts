import { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "~/shopify.server";
import { addOperationToSend, createBulkSend, markAllStarted } from "~/services/bulkSendTracking";
import { getSmartBulkMessage, processBulkSendIfReady } from "~/services/webhooks/bulkOperationHandlers/handleBulkOperationFinish";

function jsonResponse(data: any, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
        },
    });
}

export const action = async ({ request }: ActionFunctionArgs) => {
    try {
        const { session } = await authenticate.admin(request);
        const body = await request.json();

        console.log("body", body)

        const segments = Array.isArray(body) ? body : [];
        if (!segments.length) {
            return jsonResponse({ success: false, message: "No segments selected" }, 400);
        }

        // One send record for this click: the message text is fixed now, and the customers of all
        // selected segments are published together once every export has finished (each phone number once).
        const smartBulkMessage = await getSmartBulkMessage(session.shop);
        const sendId = await createBulkSend(session.shop, smartBulkMessage);

        let startedSegments = 0;
        let failedSegments = 0;

        for (const segment of segments) {
            const segmentId = segment.id;

            try {
                const response = await fetch(
                    `https://${session.shop}/admin/api/2026-01/graphql.json`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "X-Shopify-Access-Token": session.accessToken,
                        },
                        body: JSON.stringify({
                            query: `
                            mutation {
                                bulkOperationRunQuery(
                                query: """
                                {
                                    customerSegmentMembers(segmentId: "${segmentId}") {
                                    edges {
                                        node {
                                        id
                                        displayName
                                        defaultPhoneNumber {
                                            phoneNumber
                                        }
                                        }
                                    }
                                    }
                                }
                                """
                                ) {
                                bulkOperation {
                                    id
                                    status
                                }
                                userErrors {
                                    field
                                    message
                                }
                                }
                            }
                            `,
                        }),
                    }
                );

                const json = await response.json();
                const bulkOperation = json?.data?.bulkOperationRunQuery?.bulkOperation;
                const userErrors = json?.data?.bulkOperationRunQuery?.userErrors;

                if (!bulkOperation?.id) {
                    failedSegments++;
                    console.error(`[BULK_SEND] ${session.shop} send ${sendId}: could not start export for segment ${segmentId}`, userErrors?.length ? userErrors : json?.errors);
                    continue;
                }

                await addOperationToSend(sendId, session.shop, bulkOperation.id);
                startedSegments++;
            } catch (error) {
                failedSegments++;
                console.error(`[BULK_SEND] ${session.shop} send ${sendId}: error starting export for segment ${segmentId}`, error);
            }
        }

        await markAllStarted(sendId);
        console.log(`[BULK_SEND] ${session.shop} send ${sendId}: ${startedSegments} export(s) started, ${failedSegments} failed`);

        // A small segment can finish before all exports were started; publish now if everything is already done.
        processBulkSendIfReady(sendId).catch((error) =>
            console.error(`[BULK_SEND] ${session.shop} send ${sendId}: processing failed`, error)
        );

        if (!startedSegments) {
            return jsonResponse({ success: false, startedSegments, failedSegments }, 500);
        }
        return jsonResponse({ success: true, startedSegments, failedSegments }, 200);
    } catch (error) {
        console.error("Error running bulk operation:", error);
        return jsonResponse({ success: false }, 500);
    }
};
