// Pure helpers used by the LP NFT management page.
export function decodeSigned24(value) {
  const masked = BigInt(value) & 0xffffffn;
  return Number(masked >= 0x800000n ? masked - 0x1000000n : masked);
}

export function decodePositionTicks(info) {
  const packed = BigInt(info);
  return {
    tickLower: decodeSigned24((packed >> 8n) & 0xffffffn),
    tickUpper: decodeSigned24((packed >> 32n) & 0xffffffn)
  };
}

export function liquidityForPercent(liquidity, percent) {
  const total = BigInt(liquidity);
  if (total < 0n) throw new Error("流动性不能为负数");
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new Error("撤出比例必须在 1% 到 100% 之间");
  }
  const amount = percent === 100 ? total : total * BigInt(percent) / 100n;
  if (amount <= 0n) throw new Error("本次撤出流动性为 0，请提高撤出比例");
  return amount;
}

export function assertUint128(value, label = "数量") {
  const amount = BigInt(value);
  if (amount < 0n || amount > ((1n << 128n) - 1n)) {
    throw new Error(label + "超出 uint128 范围");
  }
  return amount;
}
