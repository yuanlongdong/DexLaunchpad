# DexLaunchpad

A BNB Chain token launchpad integrating Uniswap v4.

## Current milestone: one-click token creation (basic)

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
- `src/factory/TokenFactory.sol`: validates metadata and supply, deploys LaunchToken, records it and forwards the exact creation fee to Treasury. V2 adds a caller-supplied `maxFee` guard and `FACTORY_VERSION()`; the frontend refuses to submit transactions to an older factory.
- Owner and Treasury must be different addresses; the constructor, treasury setter, ownership acceptance path and deployment script enforce this separation. In production, use independently governed multisigs (for example, a Safe for protocol administration and a separate Safe for fee custody). Do not use the same EOA or Safe for both roles. Ownership transfer uses Ownable2Step: the proposed owner must explicitly accept.

### Frontend

- `frontend/index.html`: product homepage and feature navigation.
- `frontend/home.css`: responsive homepage layout.
- `frontend/create-token.html` / `frontend/create-token.css`: token creation experience.
- `frontend/create-token.js`: wallet connection, network check, fee read, transaction submission and event parsing.
- `frontend/create-liquidity.html` / `frontend/create-liquidity.js`: Uniswap V4 ERC-20/ERC-20 pool initialization, Permit2 approvals and LP NFT minting; the page remains disabled unless a verified mainnet Hook configuration is explicitly enabled.
- `frontend/manage-liquidity.html` / `frontend/manage-liquidity.js`: owner-checked LP NFT inspection, fee collection and partial/full liquidity withdrawal.
- `frontend/v4-math.mjs` and `frontend/manage-liquidity-utils.mjs`: integer-only price/liquidity math and LP position helpers.
- Browser safety tests cover disabled-network gates, wrong-chain and Hook/PoolManager binding rejection, LP ownership checks, and withdrawal limits.
- `frontend/config.js`: set the deployed factory address before publishing.

The frontend is static and uses ethers v6 from jsDelivr, matching the lightweight browser approach already used by PIPU. TokenFactory deployment is supported through Foundry CLI only; there is no browser-based factory deployment flow. Serve the `frontend/` directory from a static web host; do not open the HTML directly as a `file://` URL.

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
through `.github/workflows/pages.yml` after the Solidity CI workflow succeeds
on `main`. The homepage is `frontend/index.html`; the token creation page is
`frontend/create-token.html`. Both pages and their styles/scripts are published
without copying one page over the other. Pull requests are checked by
`.github/workflows/frontend-ci.yml` for all four pages, JavaScript syntax,
local links, CSS structure, integer-math unit tests and Playwright browser safety
tests. Solidity formatting, build and contract tests are checked independently by
`.github/workflows/solidity-ci.yml`.

Expected project-site URL:
`https://yuanlongdong.github.io/DexLaunchpad/`

If the first Pages workflow reports that Pages is not enabled, open the
repository **Settings → Pages**, set **Build and deployment → Source** to
**GitHub Actions**, save, and rerun the Pages workflow. Before publishing,
verify that `frontend/config.js` points to the intended network and deployed
TokenFactory address.

### Batch ERC-20 airdrop

The Project Operations section links to `frontend/airdrop.html`. The page accepts a CSV with `address,amount` columns, validates recipient addresses, duplicate entries, token decimal precision and the sender's token balance, and previews the exact batch before submission. A batch is limited to 200 recipients.

The non-custodial `AirdropDistributor` pulls the exact total from the connected wallet after an exact allowance approval, then distributes all transfers atomically in one transaction. It does not custody funds between transactions and charges no platform service fee in this initial release; users pay BNB network gas for the approval (when needed) and airdrop transactions.

Deploy the distributor on BSC mainnet:
```bash
forge script script/DeployAirdropDistributor.s.sol:DeployAirdropDistributor --rpc-url "$BSC_RPC_URL" --broadcast
```
Set `DEPLOYER_PRIVATE_KEY` only in your local shell or secure deployment environment; never commit it. Copy the deployed address into `frontend/airdrop-config.js` as `distributorAddress`. The page deliberately disables execution while this address is unset or has no contract code on the selected chain. Verify the deployed distributor source on BscScan before enabling the page.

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

Copy the deployed TokenFactory address into `frontend/config.js` as `factoryAddress`, then publish the `frontend/` directory. The deployment flow is CLI-only; the repository does not provide an in-browser factory deployment page. **Important:** V2 changes the `createToken` ABI. Deploy a new V2 factory and update `frontend/config.js` before publishing/using this frontend; the existing V1 factory address is not compatible.

### Scope limitation

This milestone creates tokens only. It does **not** create a Uniswap v4 pool or add liquidity. The project creator receives the entire token supply in their wallet. V4 pool creation, liquidity provisioning, LP position ownership and the trading-fee Hook will be implemented separately and must be tested before being advertised as available.
