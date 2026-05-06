import type { ApiResult } from '@shared/contracts'

export function unwrapApiResult<T>(result: ApiResult<T>): T {
  if (!result.ok || result.data === undefined) {
    throw new Error(result.error || 'Operacion fallida.')
  }

  return result.data
}
