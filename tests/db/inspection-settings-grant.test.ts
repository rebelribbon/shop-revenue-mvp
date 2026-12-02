import { expect, it } from "vitest";
import { rawClient } from "../helpers/fixtures";

it("grants inspection settings without granting table-wide or timestamp updates", async () => {
  const client = await rawClient("app");
  try {
    const { rows } = await client.query(
      "select has_column_privilege(current_user,'app.business','inspection_media_requirements','UPDATE') as settings, has_column_privilege(current_user,'app.business','updated_at','UPDATE') as timestamp, has_table_privilege(current_user,'app.business','UPDATE') as whole_table",
    );
    expect(rows[0]).toEqual({
      settings: true,
      timestamp: false,
      whole_table: false,
    });
  } finally {
    await client.end();
  }
});
