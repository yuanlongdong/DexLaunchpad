// Prefer the verified mainnet Factory saved by the PIPU-style wallet deployment page.
// Keep the known testnet Factory as a fallback until a mainnet Factory is deployed.
const MAINNET_CONFIG_KEY = "DEX_LAUNCHPAD_MAINNET_CONFIG";
let savedMainnetConfig = null;
try {
  const parsed = JSON.parse(localStorage.getItem(MAINNET_CONFIG_KEY) || "null");
  if (parsed && parsed.chainId === 56 &&
      /^0x[0-9a-fA-F]{40}$/.test(parsed.factoryAddress || "") &&
      parsed.factoryAddress.toLowerCase() !== "0x0000000000000000000000000000000000000000") {
    savedMainnetConfig = parsed;
  }
} catch {
  savedMainnetConfig = null;
}
window.DEX_LAUNCHPAD_CONFIG = Object.freeze(savedMainnetConfig || {
  chainId: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
  explorerUrl: "https://testnet.bscscan.com",
  factoryAddress: "0x3C6e386931F3b6a2a3628e082650Dc700D20b093"
});
