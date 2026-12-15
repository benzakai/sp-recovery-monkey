import { SessionNotFoundError } from "@shopify/shopify-app-remix/server";
import { unauthenticated } from "~/shopify.server";

/**
 * Returns the store's offline session with a valid (non-expired) access token.
 *
 * Use this instead of reading the Session table directly (prisma.session.findFirst / findMany)
 * in cron jobs, webhooks and other background code. With expiring offline access tokens,
 * a token read straight from the database stops working after 1 hour; the library loads the
 * session and renews the token with the stored refresh token when it is expired or expires
 * within 5 minutes, then saves the new token.
 *
 * Returns null if the store has no offline session or the token could not be renewed.
 */
export async function getOfflineSession(shop: string) {
    try {
        const { session } = await unauthenticated.admin(shop);
        if (!session?.accessToken) {
            console.error(`[getOfflineSession] Offline session for ${shop} has no access token`);
            return null;
        }
        return session as typeof session & { accessToken: string };
    } catch (error) {
        // No session stored for this shop (e.g. uninstalled): same as the old findFirst() returning null.
        // Callers already log their own "session not found" message, so stay quiet here.
        if (error instanceof SessionNotFoundError) return null;
        console.error(`[getOfflineSession] Could not load a valid offline session for ${shop}`, error);
        return null;
    }
}
