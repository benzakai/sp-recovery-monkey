import { LoaderFunctionArgs } from "@remix-run/node";
import { sendDataFromWebhooks } from "~/services/sendDataFromWebhooks";
import { processJudgemeNotRecovered } from "~/services/judgeme/judgemeEvents.server";

export async function loader({ request }: LoaderFunctionArgs) {
    try {
        await sendDataFromWebhooks();
        await processJudgemeNotRecovered();
        return { success: true };
    } catch (error) {
        console.log("ERROR", error);
        return { success: false };
    }
}