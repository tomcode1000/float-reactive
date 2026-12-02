require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("solidity-coverage");

// Load KEY=value lines from a local, git-ignored .env (no extra dependency).
const fs = require("fs");
if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const accounts = process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : [];

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  mocha: { reporter: process.env.MOCHA_REPORTER || "spec", timeout: 120000 },
  solidity: {
    version: "0.8.29", // Reactive Omni targets Solidity 0.8.29
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun" },
  },
  networks: {
    hardhat: { allowUnlimitedContractSize: false },
    lasna: { url: process.env.LASNA_RPC || "https://lasna-rpc.rnk.dev/", chainId: 5318007, accounts },
    baseSepolia: { url: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org", chainId: 84532, accounts },
    unichainSepolia: { url: process.env.UNICHAIN_SEPOLIA_RPC || "https://sepolia.unichain.org", chainId: 1301, accounts },
  },
};
