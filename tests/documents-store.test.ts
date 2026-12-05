// 서류 PDF 받기(D-36): 저장 규칙. TC-RS-01, 02. 받는 주소는 tests/documents-upload-route.test.ts
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { makeTmpDir } from './helpers/tmp';
import { DOC_UPLOAD_MAX_BYTES, saveDocFile } from '@/lib/documents/store';

const pdf = (s = 'body') => Buffer.from(`%PDF-1.7\n${s}`);

describe('saveDocFile (TC-RS-01, 02)', () => {
  test('saves as <label>_<YYYYMMDD>.pdf in the kind folder, replaces the same date, leaves no temp file', () => {
    const dir = makeTmpDir('cf-docstore-');
    expect(saveDocFile('career', '2026-12-03', pdf('a'), dir)).toEqual({ fileName: '경력기술서_20261203.pdf', replaced: false });
    expect(saveDocFile('career', '2026-12-03', pdf('b'), dir)).toEqual({ fileName: '경력기술서_20261203.pdf', replaced: true });
    expect(readFileSync(join(dir, 'career', '경력기술서_20261203.pdf'), 'utf8')).toContain('b');
    expect(readdirSync(join(dir, 'career'))).toEqual(['경력기술서_20261203.pdf']);
    saveDocFile('portfolio', '2026-11-23', pdf(), dir);
    expect(existsSync(join(dir, 'portfolio', '포트폴리오_20261123.pdf'))).toBe(true);
  });

  test('rejects non-PDF data, too large files, unknown kinds and impossible dates', () => {
    const dir = makeTmpDir('cf-docstore-');
    expect(() => saveDocFile('resume', '2026-12-03', Buffer.from('<html>'), dir)).toThrow('PDF 파일만');
    expect(() => saveDocFile('resume', '2026-12-03', Buffer.concat([pdf(), Buffer.alloc(DOC_UPLOAD_MAX_BYTES)]), dir)).toThrow('30MB');
    expect(() => saveDocFile('etc' as never, '2026-12-03', pdf(), dir)).toThrow('서류 종류');
    expect(() => saveDocFile('resume', '2026-02-30', pdf(), dir)).toThrow('날짜');
    expect(() => saveDocFile('resume', '../../x', pdf(), dir)).toThrow('날짜');
    expect(existsSync(join(dir, 'resume'))).toBe(false);
  });
});
