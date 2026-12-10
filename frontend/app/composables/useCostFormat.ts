/**
 * 成本金额格式化（纯展示工具，无厂商依赖）。
 * 成本数据来自后端成本账本（cost-ledger）落库的 costInfo / 汇总字段，
 * 这里只负责 USD/CNY 双币种文本呈现；未传 CNY 时按固定参考汇率换算。
 */
export const DEFAULT_CNY_RATE = 6.7

export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  if (usd < 0.1) return `$${usd.toFixed(3)}`
  return `$${usd.toFixed(2)}`
}

export function formatCny(cny: number): string {
  if (!Number.isFinite(cny) || cny <= 0) return '¥0.00'
  if (cny < 0.01) return `¥${cny.toFixed(4)}`
  return `¥${cny.toFixed(2)}`
}

export function formatCostPair(usd: number, cny?: number, rate?: number): string {
  const r = rate || DEFAULT_CNY_RATE
  const effectiveCny = typeof cny === 'number' && Number.isFinite(cny) ? cny : usd * r
  return `${formatUsd(usd)} (≈${formatCny(effectiveCny)})`
}

export function useCostFormat() {
  return { formatUsd, formatCny, formatCostPair }
}
