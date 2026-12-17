import type { ActionFunctionArgs } from "react-router";
import { verifyWebhook } from "../lib/verify-webhook.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await verifyWebhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Shopify can deliver this more than once. `deleteMany` on rows that are
  // already gone is a no-op, so a retry is safe.
  await db.session.deleteMany({ where: { shop } });

  // Shopify deletes an app's discounts when the app is uninstalled — its own
  // uninstall dialog says so, and on 29 Sep 2026 a test store's capped
  // discount was gone from the Discounts page seconds later. Our mirror rows
  // described discounts that no longer exist, and a reinstall inside the
  // 48 hours before `shop/redact` showed them as live, counted against the
  // plan's limit. They go now. Their
  // CapEvents go with them (onDelete: Cascade). ShopSettings stays until
  // `shop/redact`, so a quick reinstall keeps the merchant's preferences.
  await db.cappedDiscount.deleteMany({ where: { shop } });

  return new Response();
};
