import { expect, it } from "vitest";
import { documentDeliveryBase } from "@/lib/document-delivery-base";

it.each(["production", "staging", "preview", "local", "test"])(
  "permits HTTPS document links in %s",
  (APP_ENV) => {
    expect(
      documentDeliveryBase({ APP_ENV, APP_BASE_URL: "https://shop.example/" }),
    ).toBe("https://shop.example");
  },
);
it.each(["localhost", "127.0.0.1", "[::1]"])(
  "delivers local test documents through loopback %s",
  (hostname) => {
    expect(
      documentDeliveryBase({
        APP_ENV: "local",
        APP_BASE_URL: `http://${hostname}:3000`,
      }),
    ).toBe(`http://${hostname}:3000`);
  },
);
it.each(["production", "staging", "preview", ""])(
  "rejects HTTP document links outside explicit local/test environments: %s",
  (APP_ENV) => {
    expect(
      documentDeliveryBase({ APP_ENV, APP_BASE_URL: "http://localhost:3000" }),
    ).toBeNull();
  },
);
it("keeps hosted production secure even if APP_ENV is incorrectly set to local", () => {
  expect(
    documentDeliveryBase({
      APP_ENV: "local",
      VERCEL_ENV: "production",
      APP_BASE_URL: "http://localhost:3000",
    }),
  ).toBeNull();
});
it.each([
  "http://shop.example",
  "http://localhost.evil.example",
  "https://user:password@shop.example",
  "https://shop.example/#fragment",
  "https://shop.example/?token=value",
  "not a URL",
])("rejects unsafe or malformed document destinations: %s", (APP_BASE_URL) => {
  expect(documentDeliveryBase({ APP_ENV: "test", APP_BASE_URL })).toBeNull();
});
