const digits = (n: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: n, maximumFractionDigits: n }).format
export const one = digits(1)
export const two = digits(2)
export const percent = (share: number) => `${one(100 * share)}%`
export const size = (bytes: number) => (bytes < 1e9 ? `${digits(0)(bytes / 1e6)} MB` : `${one(bytes / 1e9)} GB`)
