/**
 * Verify a Shopify webhook without needing a working access token.
 *
 * `authenticate.webhook` checks the signature and then refreshes the shop's
 * offline token if it has expired. For a shop that has uninstalled, that
 * refresh is refused and the library answers 500 before our handler runs. On
 * 17 Dec 2026 that failed every delivery of a mandatory privacy webhook.
 *
 * The uninstall and compliance handlers only touch our own database, so the
 * signature is all they need. Handlers that call the Admin API should keep
 * using `authenticate.webhook`.
 *
 * Status codes match the library's: 405 for a non-POST, 400 for missing
 * headers, 401 for a signature that does not match.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export interface VerifiedWebhook {
  shop: string;
  /** Upper snake case, as the library reports it: `shop/redact` → `SHOP_REDACT`. */
  topic: string;
}

export async function verifyWebhook(request: Request): Promise<VerifiedWebhook> {
  if (request.method !== "POST") {
    throw new Response(null, { status: 405 });
  }

  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) {
    // An empty key would still produce a signature, and anyone could forge it.
    throw new Error("SHOPIFY_API_SECRET is not set; cannot verify webhooks");
  }

  const signature = request.headers.get("X-Shopify-Hmac-Sha256");
  const shop = request.headers.get("X-Shopify-Shop-Domain");
  const topic = request.headers.get("X-Shopify-Topic");
  if (!signature || !shop || !topic) {
    throw new Response(null, { status: 400 });
  }

  // The raw bytes, not parsed JSON: Shopify signs exactly what it sent.
  const body = Buffer.from(await request.arrayBuffer());
  const expected = createHmac("sha256", secret).update(body).digest();
  const received = Buffer.from(signature, "base64");
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    throw new Response(null, { status: 401 });
  }

  return { shop, topic: topic.toUpperCase().replace(/[/.]/g, "_") };
}
