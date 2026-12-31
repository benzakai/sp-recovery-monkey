// One trial rule for every plan page (Shopify App Store requirement 4.2.1: the trial shown must match the billing screen):
// a store gets the 7-day trial only on its first paid plan. Shopify's currentAppInstallation.allSubscriptions lists the
// store's subscriptions, including charges the merchant never approved (PENDING, DECLINED, EXPIRED); only approved ones
// (ACTIVE, CANCELLED, FROZEN) count as a past plan, so opening the billing screen and backing out doesn't use up the trial.
// The plan pages use the same answer to show or hide the "7 day free trial" line, so the line always matches the billing screen.
export const TRIAL_DAYS = 7;

const APPROVED_STATUSES = new Set(["ACTIVE", "CANCELLED", "FROZEN"]);
const MAX_PAGES = 5;

const SUBSCRIPTION_HISTORY_QUERY = `#graphql
  query PlanTrialHistory($after: String) {
    currentAppInstallation {
      allSubscriptions(first: 250, after: $after) {
        edges { node { status } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;

// 7 for a store that never had an approved subscription, otherwise 0. If the history can't be read, no trial is given and
// none is shown, so the page and the billing screen still agree.
export async function trialDaysFor(admin: any): Promise<number> {
    try {
        let after: string | null = null;
        for (let page = 0; page < MAX_PAGES; page++) {
            const response = await admin.graphql(SUBSCRIPTION_HISTORY_QUERY, { variables: { after } });
            const json = await response.json();
            const connection = json?.data?.currentAppInstallation?.allSubscriptions;
            if (!Array.isArray(connection?.edges)) throw new Error(JSON.stringify(json?.errors ?? "no subscription history in response"));
            if (connection.edges.some(({ node }: any) => APPROVED_STATUSES.has(node?.status))) return 0;
            if (!connection.pageInfo?.hasNextPage) return TRIAL_DAYS;
            after = connection.pageInfo.endCursor;
        }
        return 0; // more history than we read: treat as having had a plan
    } catch (error) {
        console.error("[planTrial] Could not read subscription history, no trial given", error);
        return 0;
    }
}
