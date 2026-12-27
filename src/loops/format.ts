export const number = (value: number, digits = 0) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const percent = (value: number) => `${number(100 * value, 1)}%`
export const megabytes = (bytes: number) => `${number(bytes / 1e6, 1)} MB`
export const duration = (ms: number) => (ms < 1000 ? `${number(ms)} ms` : `${number(ms / 1000, 1)} s`)
