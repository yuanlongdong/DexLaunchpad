// BNB Smart Chain Testnet TokenFactory deployment.
// Uniswap v4 contracts below are BSC MAINNET addresses only. V4 stays disabled
// until the production Hook is deployed and explicitly enabled.
window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
  explorerUrl: "https://testnet.bscscan.com",
  factoryAddress: "0x4772E5dA6FF024841104edDd89a36a89B20FC18C",
  v4: Object.freeze({
    chainId: 56,
    enabled: false,
    poolManager: "0x28e2ea090877bf75740558f6bfb36a5ffee9e9df",
    positionManager: "0x7a4a5c919ae2541aed11041a1aeee68f1287f95b",
    stateView: "0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4",
    permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    hookAddress: ""
  })
});
