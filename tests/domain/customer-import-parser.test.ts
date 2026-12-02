import { expect, it } from "vitest";
import { parseCustomerCsv, CUSTOMER_CSV_TEMPLATE } from "@/lib/customer-import";

it("reads quoted CSV, optional vehicle fields and normalized contacts", () => {
  const rows = parseCustomerCsv(
    '\uFEFFfirst_name,last_name,email,phone,make,model\r\n"Jamie, Jr.","O""Brien",JAMIE@example.test,2105550123,Honda,Civic\r\nAlex,Example,,,,\r\n',
  );
  expect(rows[0].value).toMatchObject({
    firstName: "Jamie, Jr.",
    lastName: 'O"Brien',
    email: "jamie@example.test",
    phoneE164: "+12105550123",
    vehicle: { make: "Honda", model: "Civic" },
  });
  expect(rows[1].value?.vehicle).toBeNull();
  expect(parseCustomerCsv(CUSTOMER_CSV_TEMPLATE)[0].error).toBeUndefined();
});
it("rejects broken quoting, duplicate headers, oversized files and malformed rows", () => {
  expect(() => parseCustomerCsv('first_name\n"Unclosed')).toThrow(
    /unclosed quote/,
  );
  expect(() => parseCustomerCsv("first_name,first_name\nA,B")).toThrow(
    /headers/,
  );
  expect(() => parseCustomerCsv("first_name\n" + "x".repeat(512001))).toThrow(
    /500 KB/,
  );
  expect(
    parseCustomerCsv("first_name,phone,year\nJamie,123,3000")[0].error,
  ).toMatch(/year/);
  expect(parseCustomerCsv("first_name,phone\nJamie,123")[0].error).toMatch(
    /phone number/,
  );
  expect(
    parseCustomerCsv("first_name,make,model\nJamie,Honda,")[0].error,
  ).toMatch(/make and model/);
  expect(
    parseCustomerCsv("first_name,last_name\nJamie,Example,extra")[0].error,
  ).toMatch(/fields/);
});
