import { useEffect, useState } from 'react'
import { getDataHealth, type DataHealth } from '../api/client'

const REFRESH_MS = 5 * 60 * 1000

export function useDataHealth(): DataHealth | null {
  const [health, setHealth] = useState<DataHealth | null>(null)
  useEffect(() => {
    let cancelled = false
    const load = () =>
      getDataHealth()
        .then((data) => !cancelled && setHealth(data))
        .catch(() => !cancelled && setHealth(null))
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])
  return health
}
