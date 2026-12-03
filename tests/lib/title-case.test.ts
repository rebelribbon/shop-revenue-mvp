import { expect, it } from "vitest";
import { titleCase } from "@/lib/title-case";

it("tidies all-caps makes from the VIN decoder", () => {
  expect(titleCase("HONDA")).toBe("Honda");
  expect(titleCase("MERCEDES-BENZ")).toBe("Mercedes-Benz");
  expect(titleCase("LAND ROVER")).toBe("Land Rover");
  expect(titleCase("BMW")).toBe("BMW");
  expect(titleCase("McLaren")).toBe("McLaren");
  expect(titleCase(null)).toBe("");
});
