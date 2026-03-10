import { readFile } from 'node:fs/promises';

function embeddingError(message: string, context: Record<string, unknown>): Error {
  const err = new Error(message) as Error & { name: string; context: Record<string, unknown> };
  err.name = 'EmbeddingError';
  err.context = context;
  return err;
}

interface AddedTokenRecord {
  id: number;
  content: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function getAddedTokens(root: Record<string, unknown>): AddedTokenRecord[] {
  const raw = root.added_tokens;
  if (!Array.isArray(raw)) return [];
  const out: AddedTokenRecord[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = asNumber(item.id);
    const content = asString(item.content);
    if (id === null || content === null) continue;
    out.push({ id, content });
  }
  return out;
}

function splitTextToWords(input: string): string[] {
  const normalized = input
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

  const tokens: string[] = [];
  let current = '';
  for (const char of normalized) {
    if (/\s/u.test(char)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    if (/[\p{L}\p{N}_]/u.test(char)) {
      current += char;
      continue;
    }
    if (current.length > 0) {
      tokens.push(current);
      current = '';
    }
    tokens.push(char);
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export class WordPieceTokenizer {
  private readonly vocab: Map<string, number>;
  private readonly unkId: number;
  private readonly clsId: number;
  private readonly sepId: number;
  private readonly padId: number;
  private readonly maxInputCharsPerWord: number;

  private constructor(input: {
    vocab: Map<string, number>;
    unkId: number;
    clsId: number;
    sepId: number;
    padId: number;
    maxInputCharsPerWord: number;
  }) {
    this.vocab = input.vocab;
    this.unkId = input.unkId;
    this.clsId = input.clsId;
    this.sepId = input.sepId;
    this.padId = input.padId;
    this.maxInputCharsPerWord = input.maxInputCharsPerWord;
  }

  static async fromFile(vocabPath: string): Promise<WordPieceTokenizer> {
    const raw = await readFile(vocabPath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw embeddingError('Invalid tokenizer.json', {
        vocabPath,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    if (!isRecord(parsed)) {
      throw embeddingError('Invalid tokenizer.json', { vocabPath, reason: 'root_not_object' });
    }
    const model = isRecord(parsed.model) ? parsed.model : null;
    const rawVocab = model && isRecord(model.vocab) ? model.vocab : null;
    if (!rawVocab) {
      throw embeddingError('Invalid tokenizer.json', {
        vocabPath,
        reason: 'model_vocab_missing',
      });
    }

    const vocab = new Map<string, number>();
    for (const [token, idRaw] of Object.entries(rawVocab)) {
      const id = asNumber(idRaw);
      if (id === null) continue;
      vocab.set(token, id);
    }
    for (const token of getAddedTokens(parsed)) {
      if (!vocab.has(token.content)) {
        vocab.set(token.content, token.id);
      }
    }

    const unkToken = asString(model?.unk_token) ?? '[UNK]';
    const unkId = vocab.get(unkToken) ?? vocab.get('[UNK]') ?? 100;
    const clsId = vocab.get('[CLS]') ?? 101;
    const sepId = vocab.get('[SEP]') ?? 102;
    const padId = vocab.get('[PAD]') ?? 0;
    const maxInputCharsPerWord = asNumber(model?.max_input_chars_per_word) ?? 100;

    return new WordPieceTokenizer({
      vocab,
      unkId,
      clsId,
      sepId,
      padId,
      maxInputCharsPerWord,
    });
  }

  private wordPieceTokenize(word: string): number[] {
    if (word.length === 0) return [];
    const direct = this.vocab.get(word);
    if (direct !== undefined) return [direct];
    if (word.length > this.maxInputCharsPerWord) return [this.unkId];

    const chars = Array.from(word);
    const out: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let bestTokenId: number | null = null;
      let bestNext = start;
      while (start < end) {
        const piece = chars.slice(start, end).join('');
        const vocabToken = start === 0 ? piece : `##${piece}`;
        const tokenId = this.vocab.get(vocabToken);
        if (tokenId !== undefined) {
          bestTokenId = tokenId;
          bestNext = end;
          break;
        }
        end -= 1;
      }
      if (bestTokenId === null) return [this.unkId];
      out.push(bestTokenId);
      start = bestNext;
    }
    return out;
  }

  encode(
    text: string,
    maxLength = 256,
  ): { inputIds: number[]; attentionMask: number[]; tokenTypeIds: number[] } {
    if (!Number.isInteger(maxLength) || maxLength < 2) {
      throw embeddingError('Invalid maxLength', { maxLength });
    }
    const wordIds: number[] = [];
    for (const word of splitTextToWords(text)) {
      const pieces = this.wordPieceTokenize(word);
      for (const id of pieces) wordIds.push(id);
    }

    const inputIds = [this.clsId, ...wordIds, this.sepId];
    if (inputIds.length > maxLength) {
      inputIds.length = maxLength;
      inputIds[maxLength - 1] = this.sepId;
    }

    const attentionMask = new Array<number>(inputIds.length).fill(1);
    const tokenTypeIds = new Array<number>(inputIds.length).fill(0);

    while (inputIds.length < maxLength) {
      inputIds.push(this.padId);
      attentionMask.push(0);
      tokenTypeIds.push(0);
    }

    return {
      inputIds,
      attentionMask,
      tokenTypeIds,
    };
  }
}
