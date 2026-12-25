/**
 * Semantic Text Chunker for Embedding
 *
 * Splits a document into chunks for embedding, along its structure (abstract,
 * sections, paragraphs) and its sentences. Leaves out the bibliography and
 * lines that are not text; everything else ends up in some chunk.
 */

declare let ztoolkit: ZToolkit;

export interface ChunkerOptions {
  maxChunkSize: number;      // Maximum chunk size (characters)
  minChunkSize: number;      // Shorter pieces are joined with their neighbours
  skipReferences: boolean;   // Skip reference section
}

export interface SemanticChunk {
  text: string;
  type: 'abstract' | 'keywords' | 'section' | 'paragraph';
}

interface Range {
  start: number;
  end: number;
}

interface DocumentStructure {
  abstract?: Range;
  keywords?: Range;
  references?: Range;
  sections: number[];        // Where section headings start
}

// ============== Cleaning ==============

// Letters that can appear in any document. Decomposed Hangul is not among
// them: after normalization it only remains in garbled text.
const COMMON_LETTER = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Common}\p{Script=Inherited}\uAC00-\uD7A3\u3131-\u318E]/u;

const OTHER_SCRIPTS = [
  'Cyrillic', 'Arabic', 'Hebrew', 'Thai', 'Devanagari', 'Bengali', 'Tamil', 'Telugu', 'Kannada',
  'Malayalam', 'Gujarati', 'Gurmukhi', 'Oriya', 'Sinhala', 'Georgian', 'Armenian', 'Ethiopic',
  'Khmer', 'Lao', 'Tibetan', 'Myanmar', 'Mongolian', 'Syriac', 'Thaana'
].map(name => ({ name, pattern: new RegExp(`\\p{Script=${name}}`, 'u') }));

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length;
}

/**
 * Finds the letters a reader of this document could not read. A PDF with a
 * broken font table yields letters from a dozen scripts at random, while real
 * text sticks to a few.
 */
function findUnreadableLetters(text: string): (line: string) => number {
  const scripts = new Map<string, string>(); // letter -> script, "" if common
  const scriptOf = (letter: string) => {
    let script = scripts.get(letter);
    if (script === undefined) {
      script = COMMON_LETTER.test(letter)
        ? ''
        : OTHER_SCRIPTS.find(({ pattern }) => pattern.test(letter))?.name ?? 'other';
      scripts.set(letter, script);
    }
    return script;
  };

  const counts = new Map<string, number>();
  let total = 0;
  for (const letter of text.match(/\p{L}/gu) || []) {
    const script = scriptOf(letter);
    if (!script) continue;
    counts.set(script, (counts.get(script) || 0) + 1);
    total++;
  }
  if (total === 0) return () => 0;

  // The scripts that make up nearly all of these letters
  const main: string[] = [];
  let covered = 0;
  for (const [script, count] of [...counts].sort((x, y) => y[1] - x[1])) {
    if (covered >= total * 0.9) break;
    main.push(script);
    covered += count;
  }
  const readable = new Set(main.length <= 3 ? ['', ...main] : ['']);
  return line => (line.match(/\p{L}/gu) || []).filter(letter => !readable.has(scriptOf(letter))).length;
}

/**
 * Remove lines that are not text: symbols without words, left over from
 * figures and formulas, and garbled letters.
 */
function removeGarbageLines(text: string): string {
  const countUnreadable = findUnreadableLetters(text);
  return text.split('\n').filter(line => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return true; // Keep empty lines for structure

    const valid = countMatches(trimmed, /[\p{L}\p{M}\p{N}]/gu);
    if (valid === 0 || (valid < trimmed.length * 0.3 && trimmed.length > 5)) return false;

    // Single characters are mostly artifacts, except numbers and "摘要"
    if (trimmed.length <= 2 && !/^(\d+[.、)]?|\p{Script=Han}{2})$/u.test(trimmed)) return false;

    return countUnreadable(trimmed) <= countMatches(trimmed, /\p{L}/gu) * 0.3;
  }).join('\n');
}

/**
 * Remove lines that appear too frequently (headers/footers)
 */
function removeRepeatedLines(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= 10) return text;

  const freq = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 5 && trimmed.length <= 100) {
      freq.set(trimmed, (freq.get(trimmed) || 0) + 1);
    }
  }
  const filtered = lines.filter(line => (freq.get(line.trim()) || 0) <= 3);

  // Only apply if we didn't remove too much
  return filtered.length >= lines.length * 0.9 ? filtered.join('\n') : text;
}

function cleanText(text: string): string {
  const normalized = text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\u00A0\u2000-\u200B]/g, ' ')
    .replace(/ {3,}/g, '  ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return removeRepeatedLines(removeGarbageLines(normalized)).replace(/\n{4,}/g, '\n\n\n').trim();
}

/** Tables of numbers and the like have nothing to search for. */
function isMostlyWords(text: string): boolean {
  return countMatches(text, /\p{L}/gu) >= countMatches(text, /\S/gu) * 0.2;
}

// ============== Splitting ==============

/**
 * Split into sentences without losing a character: joining the parts gives
 * the text again. A period ends a sentence only before a space, so numbers
 * like 3.14 stay whole.
 */
function splitSentences(text: string): string[] {
  return text.split(/(?<=[。！？；][”’」』）]*)(?![”’」』）])|(?<=[.!?;]["'”’)\]]*)(?=\s)/u).filter(Boolean);
}

/** Split a text without sentence marks at line breaks, commas or spaces. */
function splitLong(text: string, maxSize: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > maxSize) {
    const part = rest.slice(0, maxSize);
    const end = [/\n(?!.*\n)/s, /[，、,:：](?!.*[，、,:：])/s, /\s(?!.*\s)/s]
      .map(pattern => part.search(pattern) + 1)
      .find(position => position >= maxSize / 2)
      // Do not cut a character outside the basic plane in half
      ?? (/[\uD800-\uDBFF]$/.test(part) ? maxSize - 1 : maxSize);
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...parts, rest];
}

export class TextChunker {
  private options: ChunkerOptions;

  constructor(options: Partial<ChunkerOptions> = {}) {
    this.options = {
      maxChunkSize: options.maxChunkSize || 500,
      minChunkSize: options.minChunkSize || 50,
      skipReferences: options.skipReferences ?? true
    };
  }

  /**
   * Main entry: split a text into chunks
   */
  chunk(text: string): string[] {
    const startTime = Date.now();
    const chunks = this.chunkWithMetadata(text).map(c => c.text);
    ztoolkit.log(`[TextChunker] ${text?.length || 0} chars -> ${chunks.length} chunks with ${chunks.reduce((sum, c) => sum + c.length, 0)} chars in ${Date.now() - startTime}ms`);
    return chunks;
  }

  chunkWithMetadata(text: string): SemanticChunk[] {
    const clean = cleanText(text || '');
    if (!clean) return [];
    const pieces = this.splitByStructure(clean, this.detectStructure(clean));
    const chunks = this.mergeShortPieces(pieces.flatMap(piece => this.splitToSize(piece)));
    return chunks.length > 1 ? chunks.filter(c => isMostlyWords(c.text)) : chunks;
  }

  /**
   * Detect document structure (abstract, sections, references)
   */
  private detectStructure(text: string): DocumentStructure {
    const structure: DocumentStructure = { sections: [] };

    // Detect abstract (Chinese and English).
    // Only accept a heading at the start of a line near the beginning of the
    // document: an ordinary body use of "abstract" (e.g. "we abstract the
    // problem...") is not a heading.
    const ABSTRACT_SEARCH_WINDOW = 5000;
    const abstractPatterns = [
      /^[ \t]*(?:摘[ \t]*要|Abstract|ABSTRACT)[ \t]*[：:]?\s*[\s\S]+?(?=\n[ \t]*\n|关键词|Keywords|Key\s*words|1\s*[.、]|一[、．.]|Introduction|引言)/m,
      /^[ \t]*(?:摘[ \t]*要|Abstract|ABSTRACT)[ \t]*[：:]?\s*[\s\S]{50,800}?(?=\n[ \t]*\n)/m
    ];
    for (const pattern of abstractPatterns) {
      const match = pattern.exec(text);
      if (match && match.index <= ABSTRACT_SEARCH_WINDOW) {
        structure.abstract = { start: match.index, end: match.index + match[0].length };
        break;
      }
    }

    // Detect keywords (near the front matter as well)
    const keywords = /^(关键词|Keywords|Key\s*words)[ \t]*[：:]?[ \t]*([\s\S]*?)(?=\n[ \t]*\n|\n[一二三四五1-9])/im.exec(text);
    if (keywords && keywords.index <= ABSTRACT_SEARCH_WINDOW + 3000) {
      structure.keywords = { start: keywords.index, end: keywords.index + keywords[0].length };
    }

    // Detect section headers (Chinese numbered, Arabic numbered, Markdown)
    const sectionPattern = /^(?:[一二三四五六七八九十]+[、.．]|\d+(?:\.\d+)?[.．]|\d+\.\d+|#{1,3})\s*\S.{1,49}$/gm;
    for (const match of text.matchAll(sectionPattern)) {
      structure.sections.push(match.index!);
    }

    // Detect references section.
    // A table of contents often contains "Bibliography" or "References" near
    // the start; taking the first match there truncates the whole body. Only
    // consider headings in the last ~40% of the document and use the last one.
    const REFERENCE_MIN_FRACTION = 0.6;
    const headings = [...text.matchAll(/^[ \t]*(?:参考文献|References|Bibliography)[ \t]*[：:]?[ \t]*$/gim)];
    const start = headings.map(match => match.index!).filter(index => index >= text.length * REFERENCE_MIN_FRACTION).pop();
    if (start !== undefined) {
      const end = this.findReferencesEnd(text, start);
      // A heading that no bibliography follows is not a references section.
      if (end !== null) {
        structure.references = { start, end };
      }
    }

    return structure;
  }

  /**
   * Find where the bibliography after `start` ends. Appendices, translated
   * abstracts and the next article of a scanned issue can follow it and must
   * stay searchable. Returns null when no bibliography follows at all.
   */
  private findReferencesEnd(text: string, start: number): number | null {
    const WINDOW = 600;
    const looksBibliographic = (part: string) =>
      /(?:1[89]|20)\d{2}|\bdoi\b|et al|\[[JMDCNPR](?:\/OL)?\]|［[JMDCNPR]］|出版社|学报/i.test(part);

    const bodyStart = text.indexOf('\n', start);
    if (bodyStart < 0) return text.length;
    let end: number | null = null;
    let misses = 0;
    for (let pos = bodyStart; pos < text.length; pos += WINDOW) {
      if (looksBibliographic(text.slice(pos, pos + WINDOW))) {
        end = Math.min(pos + WINDOW, text.length);
        misses = 0;
      } else if (++misses === 2) {
        break;
      }
    }
    // Too little text to tell the two apart: trust the heading.
    if (misses < 2) return text.length;
    if (end === null) return null;
    // Cut at a line break: finish the current entry, unless that line runs on
    // into the following content.
    const lineEnd = text.indexOf('\n', end);
    return lineEnd >= 0 && lineEnd - end <= WINDOW
      ? lineEnd
      : text.lastIndexOf('\n', end);
  }

  /**
   * Cut a text at its headings and blank lines. Apart from the bibliography,
   * the pieces cover the whole text.
   */
  private splitByStructure(text: string, structure: DocumentStructure): SemanticChunk[] {
    const { abstract, keywords, references, sections } = structure;
    const cuts = new Map<number, SemanticChunk['type'] | 'references'>([[0, 'paragraph']]);
    for (const match of text.matchAll(/\n[ \t]*\n\s*/g)) cuts.set(match.index! + match[0].length, 'paragraph');
    for (const position of sections) cuts.set(position, 'section');

    // These ranges stay whole, so drop the cuts inside them
    const ranges = [
      { range: abstract, type: 'abstract' as const },
      { range: keywords, type: 'keywords' as const },
      { range: this.options.skipReferences ? references : undefined, type: 'references' as const }
    ];
    for (const { range, type } of ranges) {
      if (!range) continue;
      for (const position of [...cuts.keys()]) {
        if (position > range.start && position < range.end) cuts.delete(position);
      }
      cuts.set(range.start, type);
      if (!cuts.has(range.end)) cuts.set(range.end, 'paragraph');
    }

    const positions = [...cuts.keys()].sort((a, b) => a - b);
    return positions.flatMap((position, i) => {
      const type = cuts.get(position)!;
      const piece = text.slice(position, positions[i + 1]).trim();
      return type === 'references' || !piece ? [] : [{ text: piece, type }];
    });
  }

  /**
   * Split a piece that is too large by sentences. The last sentence of a chunk
   * is repeated in the next one to keep the context.
   */
  private splitToSize(piece: SemanticChunk): SemanticChunk[] {
    const { maxChunkSize } = this.options;
    if (piece.text.length <= maxChunkSize) return [piece];

    const chunks: string[] = [];
    let current = '';
    let last = '';
    for (const sentence of splitSentences(piece.text).flatMap(s => splitLong(s, maxChunkSize))) {
      if (current && current.length + sentence.length > maxChunkSize) {
        chunks.push(current);
        const canRepeat = last.length <= maxChunkSize / 2 && last.length + sentence.length <= maxChunkSize;
        current = canRepeat ? last : '';
      }
      current += sentence;
      last = sentence;
    }
    chunks.push(current);
    return chunks.map(text => ({ ...piece, text: text.trim() })).filter(chunk => chunk.text);
  }

  /**
   * Join neighbouring pieces up to the chunk size. With short ones, such as a
   * title or the last line of a section, it may be exceeded a little.
   */
  private mergeShortPieces(pieces: SemanticChunk[]): SemanticChunk[] {
    const { maxChunkSize, minChunkSize } = this.options;
    const isBody = (chunk: SemanticChunk) => chunk.type === 'section' || chunk.type === 'paragraph';
    const merged: SemanticChunk[] = [];
    for (const [i, piece] of pieces.entries()) {
      const last = merged[merged.length - 1];
      const isShort = last && Math.min(last.text.length, piece.text.length) < minChunkSize;
      // A heading belongs to the text after it
      const isHeading = piece.type === 'section' && piece.text.length < minChunkSize && i < pieces.length - 1;
      if (
        last &&
        ((isShort && !isHeading) || last.text.length < minChunkSize || (isBody(last) && isBody(piece))) &&
        last.text.length + piece.text.length + 2 <= maxChunkSize + (isShort ? minChunkSize : 0)
      ) {
        merged[merged.length - 1] = {
          text: `${last.text}\n\n${piece.text}`,
          type: last.type === 'paragraph' ? piece.type : last.type
        };
      } else {
        merged.push(piece);
      }
    }
    return merged;
  }
}

// ============== Singleton Factory ==============

let chunkerInstance: TextChunker | null = null;

export function getTextChunker(): TextChunker {
  chunkerInstance ??= new TextChunker();
  return chunkerInstance;
}
