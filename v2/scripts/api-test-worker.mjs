import { inject } from "vitest";

// Runs before the test file is imported, including tests that open a raw pg connection.
const url = inject("testDatabaseUrls")[Number(process.env.VITEST_POOL_ID) - 1];
if (!url) throw new Error("No test database was provisioned for this Vitest worker");
process.env.TEST_DATABASE_URL = url;
