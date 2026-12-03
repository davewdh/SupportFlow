module.exports = {
  testEnvironment: "node",
  testMatch: process.env.TEST_DATABASE_URL
    ? ["**/test/*.test.mjs"]
    : [
        "**/test/health.test.mjs",
        "**/test/config.test.mjs",
        "**/test/web-app.test.mjs",
      ],
};
