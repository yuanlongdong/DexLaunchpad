# DexLaunchpad

A BNB Chain token launchpad integrating Uniswap v4.

## Current milestone: token launch + V4 liquidity workflow foundation

The basic launch flow is:

1. User connects MetaMask or another EIP-1193 wallet.
2. The page checks/switches to the configured BNB Smart Chain network (mainnet 56 or testnet 97).
3. User enters token name, symbol, whole-token supply and decimals.
4. The frontend reads the current creation fee from TokenFactory.
5. User signs one transaction. TokenFactory deploys LaunchToken, mints the full fixed supply to the creator, registers the token and forwards the exact BNB fee to Treasury.
6. The frontend reads the TokenCreated event and displays the token and transaction links.

### Reuse from PIPU

The wallet connection, BSC chain switching, ethers v6 BrowserProvider/Contract flow, transaction pending/receipt handling and BscScan link patterns follow the existing `PIPU-MemeCoin` browser flow. PIPU's token contract and hardcoded five-wallet allocation are **not** copied: DexLaunchpad uses its own generic fixed-supply LaunchToken and TokenFactory so every creator can choose their own token parameters.

### Contracts

- `src/token/LaunchToken.sol`: fixed supply, configurable decimals (0–18), minted once to the creator. No mint authority, transfer tax, blacklist or pause switch.
- `src/factory/TokenFactory.sol`: validates metadata and supply, deploys LaunchToken, records it and forwards the exact creation fee to Treasury.
- Treasury is an externally supplied payable address. Use a multisig in production.

### Frontend

- `frontend/create-token.html`: one-click token creation page.
- `frontend/create-token.js`: wallet connection, network check, fee read, transaction submission and event parsing. Successful creation links directly to liquidity setup with the token address prefilled.
- `frontend/create-liquidity.html` / `frontend/create-liquidity.js`: separate V4 pool and LP position workflow. It checks the network, deployed contract bytecode, Hook permission bits and Hook PoolManager binding before enabling a transaction.
- `frontend/manage-liquidity.html` / `frontend/manage-liquidity.js`: LP NFT management page. It verifies the connected wallet owns the NFT, reads pool/tick/liquidity information, supports zero-liquidity decrease for LP fee collection, and partial/full liquidity withdrawal. Withdrawal supports user-specified minimum token outputs; all proceeds go directly to the connected NFT owner.
- `frontend/v4-math.mjs`: integer-only TickMath and liquidity calculations using BigInt; covered by Node unit tests.
- `frontend/config.js`: testnet TokenFactory config plus explicitly disabled BSC-mainnet V4 deployment template. Do not enable V4 until the production Hook has been deployed and verified.

The frontend is static and uses ethers v6 from jsDelivr, matching the lightweight browser approach already used by PIPU. The factory deployment page compiles pinned Solidity sources in the browser and uses the connected wallet to submit the deployment transaction. Serve the `frontend/` directory from a static web host; do not open the HTML directly as a `file://` URL.

### Network and compiler

- BNB Smart Chain mainnet: chain ID 56
- Solidity: 0.8.26
- OpenZeppelin Contracts: 5.2.0
- Foundry

### Setup and tests

```bash
forge install OpenZeppelin/openzeppelin-contracts@v5.2.0 --no-commit
forge install foundry-rs/forge-std@v1.9.6 --no-commit
forge build
forge test
```

### BSC Testnet deployment (recommended first)

BSC Testnet uses chain ID 97 (hex `0x61`), native currency `tBNB`, RPC
`https://bsc-testnet-dataseed.bnbchain.org` and explorer
`https://testnet.bscscan.com`. Confirm the network details against the
[official BNB Chain RPC documentation](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/).

Get test BNB from the [BNB Chain Testnet Faucet](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/)
(or the faucet linked from the official docs). Never use a mainnet private key
for testnet deployment.

For a testnet deployment, set `BSC_RPC_URL` to the testnet RPC and run the
same deployment command below. Then set `frontend/config.js` to:

```js
window.DEX_LAUNCHPAD_CONFIG = Object.freeze({
  chainId: 97,
  chainName: "BNB Smart Chain Testnet",
  rpcUrl: "https://bsc-testnet-dataseed.bnbchain.org",
  explorerUrl: "https://testnet.bscscan.com",
  factoryAddress: "YOUR_TESTNET_FACTORY_ADDRESS"
});
```

For mainnet, retain chain ID 56 and the mainnet RPC/explorer. Do not publish a
testnet factory address in the mainnet configuration.

## GitHub Pages deployment

The repository deploys the static frontend from `frontend/` to GitHub Pages
through `.github/workflows/pages.yml` whenever frontend files change on
`main`. The workflow creates `index.html` from the token creation page and
publishes the token creation, V4 liquidity, LP NFT management, and factory deployment pages.
It validates frontend JavaScript and V4 integer-math tests before deployment.

Expected project-site URL:
`https://yuanlongdong.github.io/DexLaunchpad/`

If the first Pages workflow reports that Pages is not enabled, open the
repository **Settings → Pages**, set **Build and deployment → Source** to
**GitHub Actions**, save, and rerun the Pages workflow. The configured testnet TokenFactory address is already used by the working
one-click token creation flow. V4 liquidity creation remains intentionally
disabled in the published config: BSC Testnet has no verified V4 deployment
configured, and the BSC-mainnet Hook still requires a separately approved
deployment and fork verification.

### Browser-based factory deployment

Open `frontend/deploy-factory.html` from an HTTPS static site. Connect MetaMask,
choose BSC Testnet (97) first, enter the Owner and Treasury addresses and the
creation fee, then click **Compile and deploy**. The page compiles the pinned
TokenFactory source in the browser using Solidity 0.8.26, optimizer 200 and
Cancun EVM settings; it fetches the project's source at a fixed Git commit and
OpenZeppelin Contracts v5.2.0 source. The compiled bytecode is sent directly
through the connected wallet. No private key is requested by the page.

After deployment, copy the generated network/factory configuration into
`frontend/config.js`. Verify the deployed address and transaction on the
matching BscScan network. Use a trusted HTTPS host and review the deployment
page source before connecting a wallet. The browser compiler depends on the
Solidity compiler CDN and GitHub raw source availability.

### Deploy TokenFactory

Set these variables in your local shell or an untracked `.env` file:

- `OWNER`: factory owner address (prefer a multisig)
- `TREASURY`: payable treasury address (prefer a multisig)
- `CREATION_FEE_WEI`: exact creation fee in wei
- `DEPLOYER_PRIVATE_KEY`: deployment key; never commit it
- `BSC_RPC_URL`: trusted BSC RPC endpoint

Then deploy:

```bash
forge script script/DeployTokenFactory.s.sol:DeployTokenFactory \
  --rpc-url "$BSC_RPC_URL" --broadcast
```

Copy the deployed TokenFactory address into `frontend/config.js` as `factoryAddress`, then publish the `frontend/` directory.

## Uniswap v4 status and safety gates

The Hook implementation and test suite are in place. CI covers TokenFactory, Hook behavior against a real local Uniswap v4
PoolManager, and PositionManager LP NFT ownership, withdrawal, partial
withdrawal, and fee-collection action paths. The frontend also runs syntax
checks and integer-math unit tests. Use the Solidity CI workflow's manual
dispatch when a branch update does not automatically start a run.

The liquidity page currently supports ERC-20/ERC-20 pools and a full-range LP
position. The creator supplies both assets and receives the PositionManager
NFT directly; the platform does not custody tokens or the NFT. The displayed
platform fee is 0.25% on both swap directions, collected by the Hook.

**Not yet production-enabled:** the Hook has not been deployed to BSC mainnet
and the frontend V4 config is deliberately disabled. Before enabling it:
1. Run BSC mainnet-fork tests against the official deployed PoolManager and
   PositionManager bytecode.
2. Deploy the Hook with the CREATE2 salt-mining script using the approved
   treasury and verify the deployed address permission bits and PoolManager.
3. Verify the Hook and all configured V4 addresses on BscScan.
4. Obtain explicit approval before any mainnet deployment or transaction.

No mainnet transaction is performed by CI. Never set `v4.enabled=true`
until all production checks and approvals are complete.
