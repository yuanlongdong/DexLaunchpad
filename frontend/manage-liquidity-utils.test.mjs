import assert from "node:assert/strict";
import {
  decodeSigned24,
  decodePositionTicks,
  liquidityForPercent,
  assertUint128
} from "./manage-liquidity-utils.mjs";

assert.equal(decodeSigned24(0x000064n), 100);
assert.equal(decodeSigned24(0xffff9cn), -100);
assert.deepEqual(decodePositionTicks((BigInt.asUintN(24, -600n) << 8n) | (600n << 32n)), {
  tickLower: -600,
  tickUpper: 600
});
assert.equal(liquidityForPercent(1000n, 25), 250n);
assert.equal(liquidityForPercent(1000n, 50), 500n);
assert.equal(liquidityForPercent(1000n, 75), 750n);
assert.equal(liquidityForPercent(1000n, 100), 1000n);
assert.throws(() => liquidityForPercent(10n, 1), /流动性为 0/);
assert.throws(() => liquidityForPercent(100n, 0), /撤出比例/);
assert.throws(() => liquidityForPercent(100n, 101), /撤出比例/);
assert.equal(assertUint128((1n << 128n) - 1n), (1n << 128n) - 1n);
assert.throws(() => assertUint128(1n << 128n, "最低收回数量"), /uint128/);
console.log("LP management utility tests passed");
