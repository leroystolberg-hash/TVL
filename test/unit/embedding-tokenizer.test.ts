import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WordPieceTokenizer } from '../../src/embedding/tokenizer.js';

function writeTokenizerFixture(): string {
  const dir = mkdtempSync(resolve(tmpdir(), 'tvl-tokenizer-'));
  const path = resolve(dir, 'tokenizer.json');
  writeFileSync(
    path,
    JSON.stringify({
      model: {
        vocab: {
          '[PAD]': 0,
          '[UNK]': 1,
          '[CLS]': 2,
          '[SEP]': 3,
          hello: 4,
          wor: 5,
          '##ld': 6,
          '!': 7,
        },
        unk_token: '[UNK]',
        max_input_chars_per_word: 100,
      },
    }),
    'utf8',
  );
  return path;
}

function writeRawTokenizerFixture(content: string): string {
  const dir = mkdtempSync(resolve(tmpdir(), 'tvl-tokenizer-raw-'));
  const path = resolve(dir, 'tokenizer.json');
  writeFileSync(path, content, 'utf8');
  return path;
}

describe('WordPieceTokenizer', () => {
  it('encodes text to ids/masks/types with padding', async () => {
    const tokenizer = await WordPieceTokenizer.fromFile(writeTokenizerFixture());
    const encoded = tokenizer.encode('Hello world!', 8);
    expect(encoded.inputIds).toEqual([2, 4, 5, 6, 7, 3, 0, 0]);
    expect(encoded.attentionMask).toEqual([1, 1, 1, 1, 1, 1, 0, 0]);
    expect(encoded.tokenTypeIds).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('uses unk token when no wordpiece decomposition exists', async () => {
    const tokenizer = await WordPieceTokenizer.fromFile(writeTokenizerFixture());
    const encoded = tokenizer.encode('nonexistent', 6);
    expect(encoded.inputIds.slice(0, 3)).toEqual([2, 1, 3]);
  });

  it('truncates to max length and keeps [SEP] as the last token', async () => {
    const tokenizer = await WordPieceTokenizer.fromFile(writeTokenizerFixture());
    const encoded = tokenizer.encode('hello world hello world', 5);
    expect(encoded.inputIds).toEqual([2, 4, 5, 6, 3]);
  });

  it('throws on invalid maxLength', async () => {
    const tokenizer = await WordPieceTokenizer.fromFile(writeTokenizerFixture());
    expect(() => tokenizer.encode('hello', 1)).toThrow('Invalid maxLength');
    expect(() => tokenizer.encode('hello', 2.5)).toThrow('Invalid maxLength');
  });

  it('uses added_tokens and max_input_chars_per_word fallback to unk', async () => {
    const path = writeRawTokenizerFixture(
      JSON.stringify({
        model: {
          vocab: {
            '[UNK]': 7,
            '[CLS]': 8,
            '[SEP]': 9,
            '[PAD]': 0,
          },
          unk_token: '[UNK]',
          max_input_chars_per_word: 3,
        },
        added_tokens: [{ id: 10, content: 'custom' }],
      }),
    );
    const tokenizer = await WordPieceTokenizer.fromFile(path);
    const custom = tokenizer.encode('custom', 4);
    expect(custom.inputIds).toEqual([8, 10, 9, 0]);

    const tooLong = tokenizer.encode('lengthy', 4);
    expect(tooLong.inputIds).toEqual([8, 7, 9, 0]);
  });

  it('throws for malformed tokenizer json documents', async () => {
    await expect(WordPieceTokenizer.fromFile(writeRawTokenizerFixture('{'))).rejects.toMatchObject({
      name: 'EmbeddingError',
      message: 'Invalid tokenizer.json',
    });

    await expect(
      WordPieceTokenizer.fromFile(
        writeRawTokenizerFixture(
          JSON.stringify({
            model: {},
          }),
        ),
      ),
    ).rejects.toMatchObject({
      name: 'EmbeddingError',
      message: 'Invalid tokenizer.json',
    });
  });
});
