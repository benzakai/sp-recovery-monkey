// From API 2026-04 Shopify removed `id` from checkouts/create + checkouts/update webhooks
// and `checkout_id` from orders/* webhooks; `token` / `checkout_token` replace them.
// https://shopify.dev/changelog/posts/removed-checkout-id-from-checkouts-and-orders-webhooks

// Key for a checkout webhook payload. Older versions send `id`; otherwise `name` ("#<number>"),
// and the token as a last resort. Create and update both use this, so they agree on the key.
export function getCheckoutIdentifier(payload: any): string | number | null {
  return (
    payload?.id ??
    (payload?.name ? String(payload.name).replace("#", "") : null) ??
    payload?.token ??
    null
  );
}

// True when a REST order belongs to the checkout, matching on the id when both sides have it,
// otherwise on the checkout token.
export function orderMatchesCheckout(order: any, checkoutId: any, checkoutToken: any): boolean {
  if (order?.checkout_id != null && checkoutId != null && String(order.checkout_id) === String(checkoutId)) {
    return true;
  }
  return !!checkoutToken && order?.checkout_token === checkoutToken;
}
