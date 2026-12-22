// The tests empty the tables, so they only ever run on a database whose name ends in "_test".
export const testDbUrl =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:local@127.0.0.1:55432/prowider_test";

if (!new URL(testDbUrl).pathname.endsWith("_test")) {
  throw new Error('TEST_DATABASE_URL must point to a database whose name ends in "_test".');
}
