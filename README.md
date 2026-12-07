# DexLaunchpad

A BNB Chain token launchpad integrating Uniswap v4.

## Current milestone: one-click token creation (basic)

The basic launch flow is:

1. User connects MetaMask or another EIP-1193 wallet.
2. The page checks/switches to BNB Smart Chain mainnet (chain ID 56).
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

- `frontend/create-token.html`: basic creation page.
- `frontend/create-token.js`: wallet connection, network check, fee read, transaction submission and event parsing.
- `frontend/config.js`: set the deployed factory address before publishing.

The frontend is static and uses ethers v6 from jsDelivr, matching the lightweight browser approach already used by PIPU. Serve the `frontend/` directory from a static web host; do not open the HTML directly as a `file://` URL.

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

### Scope limitation

This milestone creates tokens only. It does **not** create a Uniswap v4 pool or add liquidity. The project creator receives the entire token supply in their wallet. V4 pool creation, liquidity provisioning, LP position ownership and the trading-fee Hook will be implemented separately and must be tested before being advertised as available.
