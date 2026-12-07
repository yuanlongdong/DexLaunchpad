# DexLaunchpad

A BNB Chain token launchpad integrating Uniswap v4.

## Current milestone: one-click token creation

This milestone deploys a fixed-supply ERC-20 token from a single factory transaction and forwards the exact native BNB creation fee to the configured Treasury.

### Contracts

- `LaunchToken.sol`: fixed supply, configurable decimals (0–18), minted once to the creator. No mint authority, transfer tax, blacklist or pause switch.
- `TokenFactory.sol`: validates metadata and supply, deploys LaunchToken, records it and forwards the exact creation fee to Treasury.
- Treasury is an externally supplied payable address. Use a multisig in production.

### Network

- BNB Smart Chain mainnet: chain ID 56
- Solidity: 0.8.26
- OpenZeppelin Contracts: 5.2.0

### Setup

```bash
forge install OpenZeppelin/openzeppelin-contracts@v5.2.0 --no-commit
forge install foundry-rs/forge-std@v1.9.6 --no-commit
forge build
forge test
```

### Deploy

Set `OWNER`, `TREASURY`, `CREATION_FEE_WEI`, `BSC_RPC_URL`, and `DEPLOYER_PRIVATE_KEY` in your local environment. Never commit secrets.

A deployment script will be added after local compilation and tests are verified.

### Important scope limitation

This milestone creates tokens only. It does **not** create a Uniswap v4 pool or add liquidity yet. Pool creation must be implemented as a separate, tested atomic workflow using the official BNB Chain v4 PositionManager deployment and a correctly permissioned Hook address. Do not advertise pool creation as available until that integration is complete.
