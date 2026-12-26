import type { AllocationBucket, AllocationResponse } from '../api/client'

export function outOfRange(allocation: AllocationResponse): boolean {
  return (
    allocation.drift_pct != null &&
    Number(allocation.drift_pct) > Number(allocation.drift_tolerance_pct)
  )
}

// Para onde iria o próximo aporte: o segmento a que falta mais dinheiro para
// a meta. É por ele que a divisão do aporte começa (services/allocation.py).
// Nulo quando não falta em nenhum.
export function mostUnderweight(allocation: AllocationResponse): AllocationBucket | null {
  const [lowest] = allocation.buckets
    .filter((bucket) => Number(bucket.deviation_brl ?? 0) < 0)
    .sort((a, b) => Number(a.deviation_brl) - Number(b.deviation_brl))
  return lowest ?? null
}
