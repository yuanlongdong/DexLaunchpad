# DexLaunchpad Uniswap v4 implementation plan

## Scope

Keep the existing TokenFactory and one-click token creation flow unchanged. Add Uniswap v4 as a separate, opt-in liquidity workflow after token creation.

## Network facts

The official Uniswap v4 deployment registry lists BNB Smart Chain mainnet (chain ID 56):

- PoolManager: `0x28e2ea090877bf75740558f6bfb36a5ffee9e9df`
- PositionManager: `0x7a4a5c919ae2541aed11041a1aeee68f1287f95b`
- StateView: `0xd13dd3d6e93f276fafc9db9e6bb47c1180aee0c4`

Do not reuse these addresses on BSC testnet (chain ID 97). Until an official or independently verified testnet deployment is available, run integration tests against a BSC mainnet fork and keep the live testnet UI disabled for V4.

## User flow

1. Creator deploys a fixed-supply token through the existing TokenFactory.
2. Creator chooses the quote asset: a configured USDT, WBNB, or a custom ERC-20 address.
3. UI displays the exact token order, quote asset, LP fee tier, tick range, initial price, and token amounts.
4. Creator approves the required ERC-20 amounts.
5. Creator initializes the pool if it does not exist and mints a PositionManager position with the creator as the NFT recipient.
6. UI records PoolId, position NFT tokenId, transaction hashes, and explorer links.

The creator must explicitly approve and fund liquidity. The platform never supplies liquidity and never takes custody of the LP NFT.

## Fee policy

- Protocol pool LP fee is selected by the creator from supported Uniswap v4 fee values.
- Platform swap fee target: 25 bps on both buy and sell directions.
- Platform fees are collected by the Hook and sent to the configured treasury.
- Fee currency and exact-input/exact-output accounting must be specified and tested. The initial implementation should charge 25 bps on the actual swap output for exact-input swaps and on the actual input for exact-output swaps, so partial fills are not overcharged.
- Fee recipient must be a non-zero immutable or tightly governed address. No owner withdrawal of user assets is permitted.

## Contract architecture

- `DexLaunchpadHook`: a narrowly permissioned v4 hook. Only the required swap callback and return-delta permission are enabled. Its CREATE2 deployment address must encode the matching permission bits; deployment must mine and verify the salt before broadcasting.
- Liquidity position minting should initially use the official PositionManager directly from the creator wallet. A custom custody manager is intentionally avoided because it adds trust and asset-custody risk without being necessary for creator-owned positions.
- A small non-custodial `LiquidityManager` wrapper may be added only if it materially improves atomic pool initialization plus position minting. It must set the position recipient to the creator and must not retain tokens or NFTs.
- Pool metadata/indexing can be recorded in a registry, but it must not be treated as authoritative pool state.

## Required tests before deployment

1. Hook permission bits match the deployed Hook address.
2. Only the PoolManager can invoke hook callbacks.
3. Buy and sell exact-input swaps each charge exactly 25 bps of actual output.
4. Exact-output swaps charge exactly 25 bps of actual input.
5. Zero/rounding-sized fees, partial fills, both token orderings, and both swap directions are covered.
6. Fee treasury receives the fee; user receives the net output; all PoolManager deltas settle to zero.
7. Pool initialization and position minting produce the expected PoolId and an NFT owned by the creator.
8. Increasing/decreasing liquidity and collecting fees do not transfer LP ownership to the platform.
9. BSC mainnet-fork integration tests validate the configured PoolManager and PositionManager bytecode.
10. No live deployment or mainnet transaction is performed by CI.

## Delivery gates

- Gate A: pinned v4 dependencies, Hook implementation, unit tests, CI green.
- Gate B: CREATE2 deployment script and fork integration tests green.
- Gate C: non-custodial liquidity minting contract/client flow and UI tests.
- Gate D: testnet deployment only after verified v4 testnet contracts exist, otherwise mainnet rollout remains a separately approved step.
