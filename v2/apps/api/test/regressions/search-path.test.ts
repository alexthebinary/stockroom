import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../../src/db";
import { testDb } from "../helpers";

const schema = "co_900001";

/**
 * bb24bf0: a test-company client must pin search_path. Raw SQL uses unqualified
 * table names, so a Prisma schema option alone wrote stock into public.
 */
describe("bb24bf0 test-company search_path", () => {
  afterAll(async () => {
    await testDb().$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  });

  it("bb24bf0 raw SQL on a test-company client writes that schema, not public", async () => {
    const main = testDb();
    await main.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await main.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    await main.$executeRawUnsafe(`CREATE TABLE "${schema}".marker (id int primary key)`);
    const isolated = createDb(process.env.TEST_DATABASE_URL, schema);
    try {
      const setting = await isolated.$queryRawUnsafe<{ search_path: string }[]>("SHOW search_path");
      expect(setting[0]?.search_path ?? "").toContain(schema);
      await isolated.$executeRawUnsafe("INSERT INTO marker (id) VALUES (1)");
      const inSchema = await main.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${schema}".marker`);
      expect(inSchema[0]?.n).toBe(1);
      const spilled = await main.$queryRawUnsafe<{ reg: string | null }[]>("SELECT to_regclass('public.marker')::text AS reg");
      expect(spilled[0]?.reg).toBeNull();
    } finally {
      await isolated.$disconnect();
    }
  });
});
