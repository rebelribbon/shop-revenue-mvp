export const CUSTOMER_CSV_HEADERS = [
  "first_name",
  "last_name",
  "email",
  "phone",
  "year",
  "make",
  "model",
  "vin",
  "plate",
  "mileage",
] as const;
export const CUSTOMER_CSV_TEMPLATE =
  CUSTOMER_CSV_HEADERS.join(",") +
  "\nJamie,Example,jamie@example.test,2105550123,2020,Honda,Civic,,TEST123,80000\n";
