/** What the chart components draw: series of numbers over categories, each with its colour stops. */
export interface SeriesDef {
  key: string
  name: string
  data: number[]
  /** One colour, or two for a gradient (strong end first). */
  stops: string[]
  /** The period before, drawn dashed. */
  prev?: boolean
  /** The period before's own category names, for the tooltip. */
  labels?: string[]
}

/** The point under the pointer, for the card's headline and the tooltip. */
export interface Reading {
  index: number
  label: string
  value: number
  prev: number | null
  prevLabel: string | null
  mean: number | null
  rows: { key: string; name: string; color: string; value: string }[]
}
