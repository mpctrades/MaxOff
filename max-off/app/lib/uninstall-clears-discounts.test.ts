import { createHmac } from "node:crypto";

import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * The webhooks that arrive when a shop leaves.
 *
 * Uninstalling removes MaxOff's own record of the shop's discounts: Shopify
 * deletes them, and a mirror that kept them showed dead discounts as active
 * after a reinstall.
 *
 * Neither handler may depend on the shop's access token, which an uninstall
 * revokes. `shopify.server` is mocked to throw so that using it fails here.
 */

const SECRET = "test-secret";
const SHOP = "maxoff-test.myshopify.com";
const where = { where: { shop: SHOP } };

const db = vi.hoisted(() => {
  const model = () => ({ deleteMany: vi.fn(async () => ({ count: 0 })) });
  return {
    session: model(),
    cappedDiscount: model(),
    capEvent: model(),
    shopSettings: model(),
    $transaction: vi.fn(async (work: Promise<unknown>[]) => Promise.all(work)),
  };
});

vi.mock("../db.server", () => ({ default: db }));
vi.mock("../shopify.server", () => ({
  authenticate: {
    webhook: vi.fn(async () => {
      throw new Response(null, { status: 500 });
    }),
  },
}));

vi.spyOn(console, "log").mockImplementation(() => {});

const uninstalled = await import("../routes/webhooks.app.uninstalled");
const compliance = await import("../routes/webhooks.compliance");

async function call(
  action: typeof compliance.action,
  topic: string,
  signature?: string | null,
): Promise<Response> {
  const body = JSON.stringify({ shop_domain: SHOP, note: "é" });
  const headers = new Headers({
    "X-Shopify-Topic": topic,
    "X-Shopify-Shop-Domain": SHOP,
  });
  const signed =
    signature === undefined
      ? createHmac("sha256", SECRET).update(body).digest("base64")
      : signature;
  if (signed !== null) {
    headers.set("X-Shopify-Hmac-Sha256", signed);
  }

  try {
    return await action({
      request: new Request("http://x/webhooks", { method: "POST", headers, body }),
      params: {},
      context: {},
    } as unknown as Parameters<typeof action>[0]);
  } catch (thrown) {
    if (thrown instanceof Response) return thrown;
    throw thrown;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SHOPIFY_API_SECRET", SECRET);
});

describe("app/uninstalled", () => {
  test("deletes the shop's sessions and discounts without a valid token", async () => {
    const response = await call(uninstalled.action, "app/uninstalled");

    expect(response.status).toBe(200);
    expect(db.session.deleteMany).toHaveBeenCalledWith(where);
    expect(db.cappedDiscount.deleteMany).toHaveBeenCalledWith(where);
    expect(db.shopSettings.deleteMany).not.toHaveBeenCalled();
  });
});

describe("compliance", () => {
  test("shop/redact deletes everything the shop owns without a valid token", async () => {
    const response = await call(compliance.action, "shop/redact");

    expect(response.status).toBe(200);
    for (const model of [db.session, db.cappedDiscount, db.capEvent, db.shopSettings]) {
      expect(model.deleteMany).toHaveBeenCalledWith(where);
    }
  });

  test.each(["customers/redact", "customers/data_request"])(
    "%s answers 200 and deletes nothing",
    async (topic) => {
      const response = await call(compliance.action, topic);

      expect(response.status).toBe(200);
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe("signature", () => {
  test.each([
    ["wrong", createHmac("sha256", "other").update("x").digest("base64"), 401],
    ["malformed", "nope", 401],
    ["missing", null, 400],
  ])("%s is refused and deletes nothing", async (_name, signature, status) => {
    for (const [action, topic] of [
      [compliance.action, "shop/redact"],
      [uninstalled.action, "app/uninstalled"],
    ] as const) {
      expect((await call(action, topic, signature)).status).toBe(status);
    }
    expect(db.session.deleteMany).not.toHaveBeenCalled();
    expect(db.cappedDiscount.deleteMany).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test("an unset secret never verifies anything", async () => {
    vi.stubEnv("SHOPIFY_API_SECRET", "");
    await expect(
      call(
        compliance.action,
        "shop/redact",
        createHmac("sha256", "").update("x").digest("base64"),
      ),
    ).rejects.toThrow("SHOPIFY_API_SECRET");
  });
});
