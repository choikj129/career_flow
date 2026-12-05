// POST /api/documents(D-36) TC-RS-03. 데이터 폴더를 정한 뒤 라우트를 읽는다.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { makeTmpDir } from './helpers/tmp';

const pdf = () => Buffer.from('%PDF-1.7\nbody');
const MAX = 30 * 1024 * 1024;

describe('POST /api/documents (TC-RS-03)', () => {
  let POST: (req: Request) => Promise<Response>;
  let dataDir: string;

  beforeAll(async () => {
    dataDir = makeTmpDir('cf-docroute-');
    process.env.CAREER_FLOW_DATA_DIR = dataDir;
    POST = (await import('@/app/api/documents/route')).POST as never;
  });

  const request = (fields: Record<string, string | Buffer>, headers: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : new File([new Uint8Array(v)], 'x.pdf'));
    return new Request('http://127.0.0.1:3939/api/documents', { method: 'POST', body: form, headers: { host: '127.0.0.1:3939', ...headers } });
  };

  test('saves the file in the data folder and answers with its name', async () => {
    const res = await POST(request({ kind: 'resume', date: '2026-12-03', file: pdf() }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, fileName: '이력서_20261203.pdf', replaced: false });
    expect(existsSync(join(dataDir, 'documents', 'resume', '이력서_20261203.pdf'))).toBe(true);
  });

  test('rejects another origin, missing fields and bad data with Korean messages', async () => {
    const cross = await POST(request({ kind: 'resume', date: '2026-12-04', file: pdf() }, { origin: 'http://evil.example' }));
    expect(cross.status).toBe(403);
    expect(existsSync(join(dataDir, 'documents', 'resume', '이력서_20261204.pdf'))).toBe(false);

    const noFile = await POST(request({ kind: 'resume', date: '2026-12-04' }));
    expect(noFile.status).toBe(400);
    expect(((await noFile.json()) as { error: string }).error).toBe('kind·date·file을 보내세요');

    const notPdf = await POST(request({ kind: 'resume', date: '2026-12-04', file: Buffer.from('hello') }));
    expect(notPdf.status).toBe(400);
    expect(((await notPdf.json()) as { error: string }).error).toContain('PDF 파일만');

    const big = await POST(
      new Request('http://127.0.0.1:3939/api/documents', {
        method: 'POST',
        body: 'x',
        headers: { host: '127.0.0.1:3939', 'content-length': String(MAX + 2 * 1024 * 1024) },
      }),
    );
    expect(big.status).toBe(413);
  });
});
