/**
 * Neutralizes spreadsheet formula injection for free-text cells
 * while preserving numeric values and plain attendance markers if not passed here.
 */
export function sanitizeExcelText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value;
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Generates a unique, Excel-valid worksheet name (<= 31 chars, no [\\/:?*[\]], case-insensitive deduplication).
 */
export function buildUniqueSheetName(rawName, usedNames = new Set()) {
  const cleaned = String(rawName || '')
    .replace(/[\\/:?*[\]]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  const fallback = cleaned || 'Guruh';
  const base = fallback.slice(0, 31).trim() || 'Guruh';

  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }

  let suffixNum = 2;
  while (true) {
    const suffix = ` (${suffixNum})`;
    const maxBaseLen = Math.max(1, 31 - suffix.length);
    const truncated = fallback.slice(0, maxBaseLen).trim() || 'Guruh'.slice(0, maxBaseLen);
    const candidate = `${truncated}${suffix}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
    suffixNum += 1;
  }
}

const CYRILLIC_TO_LATIN_MAP = {
  А: 'A', а: 'a',
  Б: 'B', б: 'b',
  В: 'V', в: 'v',
  Г: 'G', г: 'g',
  Ғ: "G'", ғ: "g'",
  Д: 'D', д: 'd',
  Е: 'E', е: 'e',
  Ё: 'Yo', ё: 'yo',
  Ж: 'J', ж: 'j',
  З: 'Z', з: 'z',
  И: 'I', и: 'i',
  Й: 'Y', й: 'y',
  К: 'K', к: 'k',
  Қ: 'Q', қ: 'q',
  Л: 'L', л: 'l',
  М: 'M', м: 'm',
  Н: 'N', н: 'n',
  О: 'O', о: 'o',
  П: 'P', п: 'p',
  Р: 'R', р: 'r',
  С: 'S', с: 's',
  Т: 'T', т: 't',
  У: 'U', у: 'u',
  Ў: "O'", ў: "o'",
  Ф: 'F', ф: 'f',
  Х: 'X', х: 'x',
  Ҳ: 'H', ҳ: 'h',
  Ц: 'Ts', ц: 'ts',
  Ч: 'Ch', ч: 'ch',
  Ш: 'Sh', ш: 'sh',
  Щ: 'Sh', щ: 'sh',
  Ъ: "'", ъ: "'",
  Ы: 'I', ы: 'i',
  Ь: '', ь: '',
  Э: 'E', э: 'e',
  Ю: 'Yu', ю: 'yu',
  Я: 'Ya', я: 'ya',
};

/**
 * Normalizes Uzbek apostrophes/punctuation and transliterates Cyrillic to Latin
 * so jsPDF Helvetica (WinAnsi) renders cleanly without garbled glyphs.
 */
export function toPdfSafeText(value) {
  if (value === null || value === undefined) return '';
  const normalized = String(value)
    .replace(/[\u02BB\u02BC\u2018\u2019`´]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...');

  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    out += Object.prototype.hasOwnProperty.call(CYRILLIC_TO_LATIN_MAP, ch)
      ? CYRILLIC_TO_LATIN_MAP[ch]
      : ch;
  }
  return out;
}
