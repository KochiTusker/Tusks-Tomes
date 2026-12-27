// The numbers in a line of speech, whether the transcriber wrote "23",
// "twenty-three" or "twenty three". Up to 999, which covers any roll.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

export function spokenNumbers(text: string): number[] {
  const words = text.toLowerCase().match(/\d+|[a-z]+/g) ?? []
  const out: number[] = []
  let current: number | null = null
  /** What may still follow: 100 after "one hundred", 10 after "twenty". */
  let room = 0
  const flush = () => {
    if (current !== null) out.push(current)
    current = null
    room = 0
  }
  words.forEach((word, i) => {
    if (/^\d+$/.test(word)) {
      flush()
      const n = Number(word)
      if (n <= 999) out.push(n)
      return
    }
    const one = ONES.indexOf(word)
    const ten = TENS.indexOf(word)
    const value = ten >= 0 ? (ten + 2) * 10 : one
    if (value >= 0) {
      if (current !== null && value > 0 && value < room) current += value
      else {
        flush()
        current = value
      }
      room = ten >= 0 ? 10 : 0
    } else if (word === 'hundred') {
      current = current !== null && current > 0 && current < 10 ? current * 100 : 100
      room = 100
    } else if (word === 'and' && room === 100 && i + 1 < words.length) return
    else flush()
  })
  flush()
  return out
}
