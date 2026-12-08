// BNB Smart Chain Testnet TokenFactory deployment.
// V4 testnet stack has not been deployed or independently verified.
// Keep every V4 address empty and the workflow disabled until deployment checks pass.
window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
  explorerUrl: "https://testnet.bscscan.com",
  factoryAddress: "0x3C6e386931F3b6a2a3628e082650Dc700D20b093",
  v4: Object.freeze({
    chainId: 97,
    enabled: false,
    poolManager: "",
    positionManager: "",
    stateView: "",
    permit2: "",
    hookAddress: ""
  })
});
