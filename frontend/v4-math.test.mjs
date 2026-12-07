import assert from "node:assert/strict";
import {
  Q96, sqrtBigInt, sqrtRatioAtTick, fullRangeTicks,
  liquidityForAmounts, sqrtPriceX96FromRatio, parseDecimalUnits
} from "./v4-math.mjs";

assert.equal(sqrtRatioAtTick(0), Q96);
assert.equal(sqrtRatioAtTick(-887272), 4295128739n);
assert.equal(sqrtRatioAtTick(887272), 1461446703485210103287273052203988822378723970342n);
assert.equal(sqrtPriceX96FromRatio(1n, 1n), Q96);
assert.equal(sqrtBigInt(10n ** 36n), 10n ** 18n);
assert.deepEqual(fullRangeTicks(60), { lower: -887220, upper: 887220 });
assert.equal(parseDecimalUnits("1.234", 6), 1234000n);
assert.throws(() => parseDecimalUnits("1.2345678", 6));
const a = sqrtRatioAtTick(-887220);
const b = sqrtRatioAtTick(887220);
const preview = liquidityForAmounts(Q96, a, b, 10n ** 18n, 10n ** 18n);
assert(preview.liquidity > 0n);
assert(preview.amount0Used <= 10n ** 18n);
assert(preview.amount1Used <= 10n ** 18n);
console.log("V4 math tests passed");
