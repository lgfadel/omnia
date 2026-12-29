import type { AtaMinutaReasoningEffort } from '@/data/types'

export const minutaModels = [
  { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
  { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
]

export function supportsMinutaEffort(model: string, effort: AtaMinutaReasoningEffort) {
  return effort !== 'none' || !['gpt-6.3-astra', 'gpt-6.2-sol'].includes(model)
}
