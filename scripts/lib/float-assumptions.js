// The assumption whitelist a solver adopts after reviewing Float (docs/ERC7683.md). This is the only
// Float-specific knowledge a programmable solver needs; everything else comes from the resolver.
const { ethers } = require("ethers");
const { parseInterop } = require("./erc7683");

const coder = ethers.AbiCoder.defaultAbiCoder();

/** @param providerFor(chainId) -> ethers provider for reads on that chain */
function floatValidators(providerFor) {
  return {
    // Checked, not trusted: the deposit must really be escrowed on the origin chain, for the full amount.
    "float.origin-escrow": async (data) => {
      const [spokeInterop, orderId, amount] = coder.decode(["bytes", "bytes32", "uint256"], data);
      const { chainId, address } = parseInterop(spokeInterop);
      const spoke = new ethers.Contract(address, ["function escrowed(bytes32) view returns (uint256)"], await providerFor(chainId));
      return (await spoke.escrowed(orderId)) === amount;
    },
    // Reviewed and accepted (see docs/ERC7683.md): payment may be split across the two spokes; the total is amountIn.
    "float.netting": async () => true,
    // Reviewed and accepted: INSTANT repayment is provisional until the finality check; a reorged fill becomes debt.
    "float.provisional-repayment": async () => true,
    // Reviewed and accepted: Reactive Network delivers spoke logs and hub callbacks.
    "reactive.delivery": async () => true,
  };
}

module.exports = { floatValidators };
