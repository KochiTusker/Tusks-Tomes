// A picture of a card can load nothing: no style sheet and no font of the page
// reaches it. So what the card needs of them is put inside the picture.

const FONT_URL = /url\(["']?([^"')]+)["']?\)/

async function asDataUrl(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`a font did not load (HTTP ${res.status})`)
  const blob = await res.blob()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('a font could not be read'))
    reader.readAsDataURL(blob)
  })
}

/** The rules of the page that say something about what is in `card`. */
function rulesFor(rules: CSSRuleList | [], card: Element, fonts: CSSFontFaceRule[]): string {
  const uses = (selector: string) => {
    try {
      return document.documentElement.matches(selector) || card.matches(selector) || card.querySelector(selector) !== null
    } catch {
      return false
    }
  }
  return Array.from(rules, (rule): string => {
    if (rule instanceof CSSStyleRule) return uses(rule.selectorText) ? rule.cssText : ''
    if (rule instanceof CSSFontFaceRule) {
      fonts.push(rule)
      return ''
    }
    if (rule instanceof CSSKeyframesRule) return rule.name.startsWith('wrapped-') ? rule.cssText : ''
    // The picture has another size than the window, so the window answers.
    if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches ? rulesFor(rule.cssRules, card, fonts) : ''
    if (rule instanceof CSSGroupingRule) {
      const inside = rulesFor(rule.cssRules, card, fonts)
      return inside && `${rule.cssText.slice(0, rule.cssText.indexOf('{'))}{${inside}}`
    }
    // Which layer goes over which.
    return rule.cssText.startsWith('@layer') ? rule.cssText : ''
  }).join('\n')
}

/** One that a browser extension brought from elsewhere can't be read. */
function rulesOf(sheet: CSSStyleSheet): CSSRuleList | [] {
  try {
    return sheet.cssRules
  } catch {
    return []
  }
}

/** Everything that decides how the card looks, as one style sheet. */
export async function stylesFor(card: Element): Promise<string> {
  const fonts: CSSFontFaceRule[] = []
  const css = Array.from(document.styleSheets, (sheet) => rulesFor(rulesOf(sheet), card, fonts)).join('\n')
  const used = [card, ...card.querySelectorAll('*')].map((e) => getComputedStyle(e)).flatMap((s) => s.fontFamily.split(',').map((f) => f.trim().replace(/["']/g, '')))
  const faces = fonts.filter((f) => used.includes(f.style.getPropertyValue('font-family').replace(/["']/g, '')))
  const inside = await Promise.all(faces.map(async (f) => {
    const url = FONT_URL.exec(f.cssText)?.[1]
    return url ? f.cssText.replace(FONT_URL, `url("${await asDataUrl(new URL(url, f.parentStyleSheet?.href ?? location.href).href)}")`) : f.cssText
  }))
  return `${inside.join('\n')}\n${css}`
}
