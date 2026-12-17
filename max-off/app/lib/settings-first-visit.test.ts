import { Prisma } from "@prisma/client";
import { beforeEach, expect, test, vi } from "vitest";

/** Two parallel first-visit inserts must not fail the page. */

const shopSettings = vi.hoisted(() => ({
  upsert: vi.fn(),
  findUniqueOrThrow: vi.fn(),
}));
vi.mock("../db.server", () => ({ default: { shopSettings } }));

const { ensureShopSettings } = await import("../models/settings.server");

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "6" });

beforeEach(() => vi.resetAllMocks());

test("losing the insert race returns the row the winner wrote", async () => {
  const row = { shop: "a.myshopify.com" };
  shopSettings.upsert.mockRejectedValue(prismaError("P2002"));
  shopSettings.findUniqueOrThrow.mockResolvedValue(row);

  await expect(ensureShopSettings(row.shop)).resolves.toBe(row);
});

test("any other database error still surfaces", async () => {
  shopSettings.upsert.mockRejectedValue(prismaError("P1001"));

  await expect(ensureShopSettings("a.myshopify.com")).rejects.toThrow();
  expect(shopSettings.findUniqueOrThrow).not.toHaveBeenCalled();
});
