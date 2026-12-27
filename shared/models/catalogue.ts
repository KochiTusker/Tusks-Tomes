// Model ids the app names directly: the defaults, the failsafes and the
// recommended picks. They are written once here so a renamed or retired id is a
// one-line change. The tables that attach rates, grades or limits to a model
// stay where they are; they only refer to these ids.

// Gemini: the current model of each class that a new key can use. Fixed ids,
// not the `-latest` names: those can move to a dearer model without a word.
export const GEMINI_PRO = 'gemini-3.1-pro-preview'
export const GEMINI_FLASH = 'gemini-3.8-flash'
export const GEMINI_FLASH_LITE = 'gemini-3.5-flash-lite'

export const OPENROUTER_GPT_OSS_120B = 'openai/gpt-oss-120b'
export const OPENROUTER_DEEPSEEK_V4_PRO = 'deepseek/deepseek-v4-pro'

/** What the OpenRouter picker shows before the catalogue loads. Every entry is
 *  unmoderated, supports structured outputs, and declares an output ceiling at
 *  or above MAX_OUTPUT_TOKENS. */
export const OPENROUTER_STARTER_MODELS = [
  OPENROUTER_GPT_OSS_120B,
  'deepseek/deepseek-v4-flash',
  'nvidia/nemotron-3.5-lightning',
  `google/${GEMINI_FLASH}`,
  `google/${GEMINI_PRO}`,
]
