/**
 * Code 128 (set B) barcodes for printouts (1 Dec 2026, the field sales invoice), drawn as bars without a library:
 * a scanner reads the document number back. Set B covers capitals, digits and the usual signs of a document number.
 */

/** Bar and space widths of each of the 107 Code 128 symbols, in modules; the last one is Stop. */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
const START_B = 104
const STOP = 106
/** Clear space before and after the bars, in modules, so a scanner finds the start. */
const QUIET = 10

/** The bars of a Code 128 B barcode as [x, width] pairs in modules, and the total width; null when a character is outside set B. */
export function code128(text: string): { bars: [number, number][]; width: number } | null {
  const values: number[] = []
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 32 || code > 126) return null
    values.push(code - 32)
  }
  const check = values.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103
  const symbols = [START_B, ...values, check, STOP]
  const bars: [number, number][] = []
  let x = QUIET
  for (const s of symbols) {
    PATTERNS[s]!.split('').forEach((w, i) => {
      if (i % 2 === 0) bars.push([x, Number(w)])
      x += Number(w)
    })
  }
  return { bars, width: x + QUIET }
}
