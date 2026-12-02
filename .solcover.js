// solidity-coverage config: also write coverage/coverage-summary.json, which
// scripts/coverage-summary.js turns into docs/assets/coverage-summary.json and the README badge.
module.exports = {
  istanbulReporter: ["html", "lcov", "text", "json-summary"],
  skipFiles: ["test/"], // mocks used only by the tests
};
