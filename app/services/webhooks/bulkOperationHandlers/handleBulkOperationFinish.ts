import fireStoreFetchService from "~/services/fireStoreFetchService";
import { getOrCreateInstance } from "~/services/instance/instanceService";
import publishMessagePubSubService from "~/services/publishMessagePubSubService";
import readline from "node:readline";
import { Readable } from "node:stream";
import {
  claimSendIfReady,
  findSendForOperation,
  markOperationFinished,
  markSendProcessed,
} from "~/services/bulkSendTracking";

const CHUNK_SIZE = 1000;

async function* streamJsonLines(response: Response) {
  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let partialLine = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      const lines = (partialLine + chunk).split(/\r?\n/);
      
      partialLine = lines.pop() || "";

      for (const line of lines) {
        if (line.trim()) {
          yield JSON.parse(line);
        }
      }
    }
    
    if (partialLine.trim()) {
      yield JSON.parse(partialLine);
    }
  } finally {
    reader.releaseLock();
  }
}


function extractCustomer(json: any) {
  const phone = json?.defaultPhoneNumber?.phoneNumber;

  if (!phone) return null;

  return {
    name: json.displayName || "",
    phoneNumber: phone,
  };
}

async function publishInChunks({
  customers,
  instance,
  smartBulkMessage,
}: {
  customers: any[];
  instance: any;
  smartBulkMessage: any;
}) {
  const message = {
    customers,
    messageContent: smartBulkMessage,
    greenAPIId: instance.idInstance,
    storeId: instance.shop,
    greenAPIKey: instance.apiTokenInstance,
    greenAPIUrl: instance.apiUrl,
    provider: instance.provider,
  };
  // Log counts only: the message carries the store's Green API key and customers' phone numbers
  console.log(`[BULK_SEND] ${instance.shop} publishing ${customers.length} customer(s) to bulk_sending`);
    await publishMessagePubSubService(
      "bulk_sending",
      JSON.stringify(message)
    );
}

async function processBulkJsonl({
  url,
  instance,
  smartBulkMessage,
}: {
  url: string;
  instance: any;
  smartBulkMessage: any;
}) {
  const response = await fetch(url);

  if (!response.ok || !response.body) {
    throw new Error("Failed to download bulk JSONL file");
  }

  let batch: any[] = [];

  for await (const json of streamJsonLines(response)) {
    const customer = extractCustomer(json);

    if (!customer) continue; // ignoring customers without phone

    batch.push(customer);

    if (batch.length >= CHUNK_SIZE) {
      await publishInChunks({
        customers: batch,
        instance,
        smartBulkMessage,
      });

      batch = []; // resetting batch
    }
  }

  // sending remaining customers
  if (batch.length > 0) {
    await publishInChunks({
      customers: batch,
      instance,
      smartBulkMessage,
    });
  }
}


async function fetchBulkOperation(session: any, bulkOperationId: string) {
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
          {
            bulkOperation(id: "${bulkOperationId}") {
              id
              status
              errorCode
              createdAt
              completedAt
              objectCount
              fileSize
              url
              partialDataUrl
            }
          }
        `,
      }),
    }
  );

  if (!response.ok) {
    throw new Error("Failed to fetch bulk operation details");
  }

  const json = await response.json();
  return json.data?.bulkOperation;
}

const DEFAULT_SMART_BULK_MESSAGE = {
  header: "👋 Hi [Customer's Name],",
  content:
    "✨ Exciting news from our store ✨\n🎉 Limited-time sale!",
};

// The Smart Bulk message as saved by the merchant, or the default text if none is saved.
export async function getSmartBulkMessage(shop: string) {
  const smartBulkMessage = await fireStoreFetchService("SmartBulkMessage", shop);
  if (!smartBulkMessage?.content) {
    return { shop, ...DEFAULT_SMART_BULK_MESSAGE };
  }
  return smartBulkMessage;
}

// Compare phone numbers by digits only, so "+1 980-402-6728" and "+19804026728" count as the same number.
const normalizePhone = (phone: string) => String(phone).replace(/\D/g, "");

/**
 * Publishes the customers of a tracked send once all its exports have finished.
 * Reads every export with one shared list of phone numbers, so each number is published once
 * per send, even if it is in several of the selected segments.
 */
export async function processBulkSendIfReady(sendId: string) {
  const send = await claimSendIfReady(sendId);
  if (!send) return; // exports still running, or another webhook is already processing this send

  const instance = await getOrCreateInstance(send.shop);
  const seenPhones = new Set<string>();
  const summary = { exports: 0, exportsSkipped: 0, published: 0, duplicatesSkipped: 0, withoutPhone: 0 };
  let batch: any[] = [];

  const publishBatch = async () => {
    if (!batch.length) return;
    await publishInChunks({ customers: batch, instance, smartBulkMessage: send.messageContent });
    summary.published += batch.length;
    batch = [];
  };

  for (const [operationKey, operation] of Object.entries(send.operations || {})) {
    if (!operation.url) {
      // Failed or canceled export, or a segment without customers (Shopify returns no file then)
      summary.exportsSkipped++;
      console.warn(`[BULK_SEND] ${send.shop} send ${sendId}: export ${operationKey} has no file (status ${operation.status})`);
      continue;
    }

    try {
      const response = await fetch(operation.url);
      if (!response.ok || !response.body) {
        throw new Error(`Failed to download bulk JSONL file (HTTP ${response.status})`);
      }

      for await (const json of streamJsonLines(response)) {
        const customer = extractCustomer(json);
        if (!customer) {
          summary.withoutPhone++;
          continue;
        }

        const phoneKey = normalizePhone(customer.phoneNumber);
        if (!phoneKey) {
          summary.withoutPhone++;
          continue;
        }
        if (seenPhones.has(phoneKey)) {
          summary.duplicatesSkipped++;
          continue;
        }
        seenPhones.add(phoneKey);

        batch.push(customer);
        if (batch.length >= CHUNK_SIZE) await publishBatch();
      }
      summary.exports++;
    } catch (error) {
      // One broken export must not stop the other segments of the send
      summary.exportsSkipped++;
      console.error(`[BULK_SEND] ${send.shop} send ${sendId}: could not read export ${operationKey}`, error);
    }
  }

  await publishBatch();
  console.log(`[BULK_SEND] ${send.shop} send ${sendId} finished`, summary);
  await markSendProcessed(sendId, summary).catch((error) =>
    console.error(`[BULK_SEND] could not save the summary for send ${sendId}`, error)
  );
}

export async function handleBulkOperationFinish({
  payload,
  session,
  shop,
}: {
  payload: any;
  session: any;
  shop: string;
}) {
  const operationGid = payload.admin_graphql_api_id;
  const sendId = await findSendForOperation(operationGid);

  if (sendId) {
    // Tracked send: record this export's result, then publish once every segment is done
    let bulkOperation: any = null;
    try {
      bulkOperation = await fetchBulkOperation(session, operationGid);
    } catch (error) {
      console.error(`[BULK_SEND] ${shop}: could not load export ${operationGid}`, error);
    }

    await markOperationFinished(sendId, operationGid, {
      status: String(bulkOperation?.status || payload?.status || "FAILED").toUpperCase(),
      url: bulkOperation?.url || null,
    });
    await processBulkSendIfReady(sendId);
    return;
  }

  // Export started before send tracking existed: publish it on its own, as before
  const bulkOperation = await fetchBulkOperation(session, operationGid);

  if (!bulkOperation?.url) {
    console.warn("Bulk operation has no URL");
    return;
  }

  const instance = await getOrCreateInstance(shop);
  const smartBulkMessage = await getSmartBulkMessage(shop);

  await processBulkJsonl({
    url: bulkOperation.url,
    instance,
    smartBulkMessage,
  });

  // console.log("Bulk processing completed successfully");
}
