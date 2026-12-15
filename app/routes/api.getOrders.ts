import { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";

// REST was removed from @shopify/shopify-app-remix v4, so this uses the GraphQL Admin API.
const ORDERS_QUERY = `#graphql
  query getOrders($first: Int!) {
    orders(first: $first, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id
          name
          createdAt
          displayFinancialStatus
          displayFulfillmentStatus
          totalPriceSet { shopMoney { amount currencyCode } }
          customer { id email phone }
        }
      }
    }
  }
`;

export async function loader({ request }: ActionFunctionArgs) {
    const { admin } = await authenticate.admin(request);

    try {
        const response = await admin.graphql(ORDERS_QUERY, { variables: { first: 50 } });
        const json = await response.json();

        return { data: json?.data?.orders?.edges?.map((edge: any) => edge.node) ?? [] };

    } catch (error) {
        console.log("ERROR", error);
        return { success: false };
    }
}
