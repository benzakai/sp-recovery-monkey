import { FieldPath, FieldValue } from "@google-cloud/firestore";
import { firestore } from "~/utils/firestore.server";

/**
 * Tracks one Smart Bulk send (one click on "Send") across the separate Shopify bulk exports
 * it starts, one per selected segment. The customers are only published once every export
 * of the send has finished, so a phone number that is in several segments is sent once.
 *
 * bulkSends/{sendId}              shop, message text at click time, the exports and their status
 * bulkSendOperations/{exportId}   which send an export belongs to (looked up by the finish webhook)
 */

const SENDS_COLLECTION = "bulkSends";
const OPERATIONS_COLLECTION = "bulkSendOperations";
const RECORD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type BulkSendOperation = {
    status: string; // RUNNING until the finish webhook arrives, then Shopify's status (COMPLETED, FAILED, CANCELED, ...)
    url: string | null;
};

export type BulkSendRecord = {
    shop: string;
    messageContent: any;
    operations: Record<string, BulkSendOperation>;
    allStarted: boolean;
    processing: boolean;
};

// "gid://shopify/BulkOperation/123" -> "123"
export function bulkOperationKey(operationGid: string) {
    return String(operationGid).split("/").pop() || String(operationGid);
}

const expiresAt = () => new Date(Date.now() + RECORD_TTL_MS);

export async function createBulkSend(shop: string, messageContent: any): Promise<string> {
    const ref = firestore.collection(SENDS_COLLECTION).doc();
    await ref.set({
        shop,
        messageContent,
        operations: {},
        allStarted: false,
        processing: false,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: expiresAt(),
    });
    return ref.id;
}

export async function addOperationToSend(sendId: string, shop: string, operationGid: string) {
    const key = bulkOperationKey(operationGid);
    const batch = firestore.batch();
    batch.set(firestore.collection(OPERATIONS_COLLECTION).doc(key), { sendId, shop, expiresAt: expiresAt() });
    batch.update(
        firestore.collection(SENDS_COLLECTION).doc(sendId),
        new FieldPath("operations", key),
        { status: "RUNNING", url: null }
    );
    await batch.commit();
}

// Called after all segments were started (or failed to start), so the send knows its full list of exports.
export async function markAllStarted(sendId: string) {
    await firestore.collection(SENDS_COLLECTION).doc(sendId).update({ allStarted: true });
}

// Returns the send an export belongs to, or null for exports started before send tracking existed.
export async function findSendForOperation(operationGid: string): Promise<string | null> {
    const doc = await firestore.collection(OPERATIONS_COLLECTION).doc(bulkOperationKey(operationGid)).get();
    return doc.exists ? (doc.data()?.sendId ?? null) : null;
}

export async function markOperationFinished(sendId: string, operationGid: string, operation: BulkSendOperation) {
    await firestore.collection(SENDS_COLLECTION).doc(sendId).update(
        new FieldPath("operations", bulkOperationKey(operationGid)),
        operation
    );
}

/**
 * Returns the send once, when all its exports are started and finished, and marks it as processing.
 * Returns null while exports are still running, or when another webhook already claimed it.
 */
export async function claimSendIfReady(sendId: string): Promise<BulkSendRecord | null> {
    const ref = firestore.collection(SENDS_COLLECTION).doc(sendId);
    return firestore.runTransaction(async (transaction) => {
        const doc = await transaction.get(ref);
        if (!doc.exists) return null;

        const send = doc.data() as BulkSendRecord;
        if (send.processing || !send.allStarted) return null;
        if (Object.values(send.operations || {}).some((operation) => operation.status === "RUNNING")) return null;

        transaction.update(ref, { processing: true, processingStartedAt: FieldValue.serverTimestamp() });
        return send;
    });
}

export async function markSendProcessed(sendId: string, summary: Record<string, number>) {
    await firestore.collection(SENDS_COLLECTION).doc(sendId).update({
        processedAt: FieldValue.serverTimestamp(),
        summary,
    });
}
