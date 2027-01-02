// Original source snapshot from apps/server/src/orchestration-v2/messageSearchIndex.ts (cjkSearchPairs).
// Pure function without Effect/Schema imports.

const CJK_LETTER =
  "\\u3041-\\u3096\\u309d-\\u309f\\u30a1-\\u30fa\\u30fc-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff";
const CJK_WORD = new RegExp(`^[${CJK_LETTER}]{2,}$`);
const CJK_RUNS = new RegExp(`[${CJK_LETTER}]{2,}`, "g");
// Decomposed Hangul starts at U+1100; nothing below it is or composes to a CJK letter.
const MAY_HOLD_CJK = /[\u1100-\uffff]/;

export const isCjkWord = (token: string) => CJK_WORD.test(token);

export const cjkSearchPairs = (text: string): string | null => {
  if (!MAY_HOLD_CJK.test(text)) return null;
  const seen = new Set<number>();
  const pairs: string[] = [];
  // The regex skips non-CJK text natively; only letters inside a run are read one by one.
  for (const [run] of text.normalize("NFC").matchAll(CJK_RUNS)) {
    for (let i = 1; i < run.length; i += 1) {
      const key = (run.charCodeAt(i - 1) << 16) | run.charCodeAt(i);
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push(run.slice(i - 1, i + 1));
      }
    }
  }
  return pairs.length === 0 ? null : pairs.join(" ");
};
