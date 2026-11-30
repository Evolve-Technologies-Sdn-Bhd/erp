import type { BoardCard } from '@/api/boards'
import { downloadCsv } from '@/utils/csv'
import { fontFamily, inkOf } from './chartKit'
import { monthLabel } from './format'

/** Saving a chart: its numbers as a CSV (numbers kept as numbers), or its picture as a PNG under its title. */

const fileName = (title: string) => title.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'chart'

export function chartCsv(card: BoardCard): void {
  const d = card.data
  if (!d || d.kind !== 'chart') return
  if (!d.categories.length) {
    downloadCsv(`${fileName(card.title)}.csv`, [[d.measure, 'Value'], [d.measure, d.total], ...(d.target ? [['Target', d.target]] : []), ...(d.previous ? [['Before', d.previous]] : [])])
    return
  }
  const many = d.series.length > 1
  const head = [d.dateAxis ? 'Month' : card.title, ...d.series.map((s) => (many ? s.name : d.measure))]
  const rows = d.categories.map((c, i) => [d.dateAxis ? monthLabel(c, true) : c, ...d.series.map((s) => s.data[i] ?? '0')])
  downloadCsv(`${fileName(card.title)}.csv`, [head, ...rows])
}

/** The chart as drawn: its SVG at twice its size, under the title and a line saying what it covers. */
export async function chartPng(chartId: string, title: string, meta: string, dark: boolean): Promise<void> {
  const svg = document.querySelector(`svg[data-chart="${CSS.escape(chartId)}"]`)
  if (!svg) throw new Error('The chart is not drawn yet.')
  const w = Number(svg.getAttribute('width')) || 600
  const h = Number(svg.getAttribute('height')) || 300
  const clone = svg.cloneNode(true) as SVGElement
  clone.removeAttribute('class')
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error('The chart could not be turned into a picture.'))
    i.src = src
  })
  const ink = inkOf(dark)
  const PAD = 28
  const width = PAD * 2 + w
  const height = PAD + 60 + h + PAD
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The chart could not be turned into a picture.')
  ctx.scale(scale, scale)
  ctx.fillStyle = ink.surface
  ctx.fillRect(0, 0, width, height)
  const family = fontFamily()
  ctx.fillStyle = ink.text
  ctx.font = `600 18px ${family}`
  ctx.fillText(title, PAD, PAD + 18)
  ctx.fillStyle = ink.muted
  ctx.font = `400 12px ${family}`
  ctx.fillText(meta, PAD, PAD + 40)
  ctx.drawImage(img, PAD, PAD + 60, w, h)
  const a = document.createElement('a')
  a.href = canvas.toDataURL('image/png')
  a.download = `${fileName(title)}.png`
  a.click()
}
