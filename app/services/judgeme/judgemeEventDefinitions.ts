// The events CartKeeper declares to Judge.me Email on every connect (PUT /event_definitions sends the full list).
// Keys must never change once merchants build flows on them.

export const JUDGEME_EVENTS = {
    abandonedCheckout: "cartkeeper_abandoned_checkout",
    cartNotRecovered: "cartkeeper_cart_not_recovered",
    whatsappFailed: "cartkeeper_whatsapp_failed",
} as const;

// Details shared by all three events (built in judgemeEvents.server.ts -> buildCheckoutDetails)
const CHECKOUT_DETAILS = [
    { key: "first_name", label: "Customer first name", nullable: true },
    { key: "checkout_url", label: "Checkout recovery link", nullable: true },
    { key: "total_price", label: "Cart total" },
    { key: "currency", label: "Currency" },
    { key: "line_items", label: "Cart items (title, variant_title, quantity, price, image_url)" },
    { key: "abandoned_at", label: "Abandoned at", nullable: true },
];

export const JUDGEME_EVENT_DEFINITIONS = [
    {
        key: JUDGEME_EVENTS.abandonedCheckout,
        name: "CartKeeper Abandoned Checkout",
        description: "A shopper left checkout without completing the order.",
        details: CHECKOUT_DETAILS,
    },
    {
        key: JUDGEME_EVENTS.cartNotRecovered,
        name: "CartKeeper Cart Not Recovered",
        description: "The abandoned checkout still has no completed order after the recovery period.",
        details: CHECKOUT_DETAILS,
    },
    {
        key: JUDGEME_EVENTS.whatsappFailed,
        name: "CartKeeper WhatsApp Failed",
        description: "The WhatsApp recovery message for this abandoned checkout could not be delivered.",
        details: [...CHECKOUT_DETAILS, { key: "failure_reason", label: "Failure reason", nullable: true }],
    },
];
