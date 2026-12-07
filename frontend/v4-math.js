// Exact integer helpers for Uniswap v4 full-range liquidity previews.
// Ported from Uniswap TickMath; all calculations use BigInt (never JS floating point).
export const Q96 = 1n << 96n;
const Q128 = 1n << 128n;
const MAX_UINT256 = (1n << 256n) - 1n;

export function sqrtBigInt(value) {
  if (value < 0n) throw new Error("平方根输入不能为负数");
  if (value < 2n) return value;
  let x = 1n << (BigInt(value.toString(2).length) + 1n >> 1n);
  for (;;) {
    const y = (x + value / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

export function sqrtRatioAtTick(tick) {
  if (!Number.isInteger(tick) || tick < -887272 || tick > 887272) throw new Error("Tick 超出 Uniswap 范围");
  const abs = Math.abs(tick);
  const c = [
    0xfffcb933bd6fad37aa2d162d1a594001n, 0xfff97272373d413259a46990580e213an,
    0xfff2e50f5f656932ef12357cf3c7fdccn, 0xffe5caca7e10e4e61c3624eaa0941cd0n,
    0xffcb9843d60f6159c9db58835c926644n, 0xff973b41fa98c081472e6896dfb254c0n,
    0xff2ea16466c96a3843ec78b326b52861n, 0xfe5dee046a99a2a811c461f1969c3053n,
    0xfcbe86c7900a88aedcffc83b479aa3a4n, 0xf987a7253ac413176f2b074cf7815e54n,
    0xf3392b0822b70005940c7a398e4b70f3n, 0xe7159475a2c29b7443b29c7fa6e889d9n,
    0xd097f3bdfd2022b8845ad8f792aa5825n, 0xa9f746462d870fdf8a65dc1f90e061e5n,
    0x70d869a156d2a1b890bb3df62baf32f7n, 0x31be135f97d08fd981231505542fcfa6n,
    0x9aa508b5b7a84e1c677de54f3e99bc9n, 0x5d6af8dedb81196699c329225ee604n,
    0x2216e584f5fa1ea926041bedfe98n, 0x48a170391f7dc42444e8fa2n
  ];
  let ratio = (abs & 1) ? c[0] : Q128;
  for (let bit = 1; bit < 20; bit++) if (abs & (1 << bit)) ratio = (ratio * c[bit]) >> 128n;
  if (tick > 0) ratio = MAX_UINT256 / ratio;
  const shifted = ratio >> 32n;
  return shifted + ((ratio & ((1n << 32n) - 1n)) === 0n ? 0n : 1n);
}

export function fullRangeTicks(tickSpacing) {
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0) throw new Error("Tick spacing 无效");
  return {
    lower: Math.ceil(-887272 / tickSpacing) * tickSpacing,
    upper: Math.floor(887272 / tickSpacing) * tickSpacing
  };
}

export function liquidityForAmounts(sqrtP, sqrtA, sqrtB, amount0, amount1) {
  if (!(sqrtA < sqrtP && sqrtP < sqrtB)) throw new Error("当前价格不在全区间范围内");
  if (amount0 <= 0n || amount1 <= 0n) throw new Error("两种代币数量都必须大于 0");
  const l0 = (amount0 * sqrtP * sqrtB) / (Q96 * (sqrtB - sqrtP));
  const l1 = (amount1 * Q96) / (sqrtP - sqrtA);
  const liquidity = l0 < l1 ? l0 : l1;
  if (liquidity <= 0n) throw new Error("流动性数量过小，无法创建头寸");
  const amount0Used = ceilDiv(liquidity * Q96 * (sqrtB - sqrtP), sqrtP * sqrtB);
  const amount1Used = ceilDiv(liquidity * (sqrtP - sqrtA), Q96);
  return { liquidity, amount0Used, amount1Used };
}
function ceilDiv(a, b) { return (a + b - 1n) / b; }

export function sqrtPriceX96FromRatio(numerator, denominator) {
  if (numerator <= 0n || denominator <= 0n) throw new Error("初始价格必须大于 0");
  return sqrtBigInt((numerator * Q96 * Q96) / denominator);
}

export function parseDecimalUnits(value, decimals) {
  const text = String(value).trim();
  if (!/^\\d+(\\.\\d+)?$/.test(text)) throw new Error("请输入有效的非负数字");
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) throw new Error(`小数位不能超过 ${decimals} 位`);
  return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}
