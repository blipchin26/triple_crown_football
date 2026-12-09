export function upsetPoints(p: number) {
  const probability = Math.max(p > 1 ? p / 100 : p, 0.01)
  const basePoints = 10 * Math.pow(probability, -0.9)
  const favoriteMultiplier = probability <= 0.6
    ? 1
    : Math.sqrt(Math.max(0, (1 - probability) / 0.4))
  const upsetBoost = probability < 0.5
    ? 1 + 0.05 * ((0.5 - probability) / 0.49)
    : 1
  return Math.max(1, Math.round(basePoints * favoriteMultiplier * upsetBoost))
}
