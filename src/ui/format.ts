const digits = (n: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: n, maximumFractionDigits: n }).format
export const one = digits(1)
export const two = digits(2)
