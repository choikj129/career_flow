// 이력서 서류 동기화 스크립트(D-36). 진짜 스크립트를 node로 실행하고, 앱 대신 가짜 HTTP 서버가 요청을 받는다. TC-RS-05~10
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { makeTmpDir } from './helpers/tmp';

const SCRIPT = join(process.cwd(), 'scripts', 'sync-resume-docs.mjs');

type Got = { path: string; fields: Record<string, string>; files: { field: string; name: string; size: number }[] };
type KitAnswer = { ok: true; unchanged: boolean; kitId: number; errorCount: number; errors: { file: string; where: string; message: string }[] };

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/** 가짜 앱: 받은 요청을 모으고, /api/kit에는 kitAnswer를 돌려준다. */
async function fakeApp(kitAnswer: KitAnswer = { ok: true, unchanged: false, kitId: 17, errorCount: 0, errors: [] }) {
  const got: Got[] = [];
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) });
    const form = await r.formData();
    const entry: Got = { path: req.url ?? '', fields: {}, files: [] };
    for (const [k, v] of form.entries()) {
      if (typeof v === 'string') entry.fields[k] = v;
      else entry.files.push({ field: k, name: v.name, size: v.size });
    }
    got.push(entry);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/kit') res.end(JSON.stringify(kitAnswer));
    else res.end(JSON.stringify({ ok: true, fileName: `${entry.fields.kind}_${entry.fields.date}.pdf`, replaced: false }));
  });
  await new Promise<void>((ok) => server!.listen(0, '127.0.0.1', ok));
  return { got, url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}` };
}

/** 가상의 이력서 프로젝트: 키트 3개, 문서 PDF 2개, 설정 파일. */
function project(app: string) {
  const root = makeTmpDir('cf-resume-proj-');
  mkdirSync(join(root, '기본'), { recursive: true });
  mkdirSync(join(root, '.claude', 'rules'), { recursive: true });
  writeFileSync(join(root, '기본', '가이드.md'), '# 가이드');
  writeFileSync(join(root, '기본', '마스터.md'), '# 마스터');
  writeFileSync(join(root, '.claude', 'rules', 'writing.md'), '# 규칙');
  writeFileSync(join(root, '가상_이력서.pdf'), '%PDF-1.7 resume');
  writeFileSync(join(root, '가상_경력기술서.pdf'), '%PDF-1.7 career');
  const when = new Date(2026, 11, 3, 15, 0, 0); // 로컬 2026-12-03
  utimesSync(join(root, '가상_이력서.pdf'), when, when);
  utimesSync(join(root, '가상_경력기술서.pdf'), when, when);
  const config = join(root, '.claude', 'career-flow-sync.json');
  writeFileSync(
    config,
    JSON.stringify({
      app,
      kit: [
        { path: '기본/가이드.md', as: '가이드.md' },
        { path: '기본/마스터.md', as: '마스터.md' },
        { path: '.claude/rules/writing.md', as: '작성규칙.md' },
      ],
      documents: [
        { path: '가상_이력서.pdf', kind: 'resume' },
        { path: '가상_경력기술서.pdf', kind: 'career' },
      ],
    }),
  );
  return { root, config, state: join(root, '.claude', 'career-flow-sync.state.json') };
}

/** 스크립트 실행. hook이 있으면 Stop 훅처럼 표준입력으로 넘긴다. */
function run(config: string, opts: { hook?: Record<string, unknown>; args?: string[] } = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((ok) => {
    const p = spawn(process.execPath, [SCRIPT, '--config', config, ...(opts.args ?? [])], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('close', (code) => ok({ code, stdout, stderr }));
    p.stdin.end(opts.hook ? JSON.stringify(opts.hook) : '');
  });
}

const STOP = { hook_event_name: 'Stop', stop_hook_active: false };

describe('sync-resume-docs.mjs', () => {
  test('TC-RS-05 first run sends the whole kit and both PDFs, then records state', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    const r = await run(p.config, { hook: STOP });
    expect(r.code).toBe(0);
    const kit = app.got.filter((g) => g.path === '/api/kit');
    expect(kit).toHaveLength(1);
    expect(kit[0].files.map((f) => f.name).sort()).toEqual(['가이드.md', '마스터.md', '작성규칙.md']);
    const docs = app.got.filter((g) => g.path === '/api/documents');
    expect(docs.map((d) => d.fields).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: 'career', date: '2026-12-03' },
      { kind: 'resume', date: '2026-12-03' },
    ]);
    const out = JSON.parse(r.stdout) as { systemMessage: string };
    expect(out.systemMessage).toContain('키트');
    expect(out.systemMessage).toContain('resume_2026-12-03.pdf');
    expect(existsSync(p.state)).toBe(true);
  });

  test('TC-RS-06 nothing changed: no request and no output', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    await run(p.config, { hook: STOP });
    const before = app.got.length;
    const r = await run(p.config, { hook: STOP });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe('');
    expect(app.got.length).toBe(before);
  });

  test('TC-RS-07 only a changed PDF is sent; a changed kit file sends the whole kit again', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    await run(p.config, { hook: STOP });
    app.got.length = 0;
    writeFileSync(join(p.root, '가상_경력기술서.pdf'), '%PDF-1.7 career v2');
    await run(p.config, { hook: STOP });
    expect(app.got.map((g) => g.path)).toEqual(['/api/documents']);
    expect(app.got[0].fields.kind).toBe('career');

    app.got.length = 0;
    writeFileSync(join(p.root, '기본', '마스터.md'), '# 마스터 v2');
    await run(p.config, { hook: STOP });
    expect(app.got.map((g) => g.path)).toEqual(['/api/kit']);
    expect(app.got[0].files).toHaveLength(3);
  });

  test('TC-RS-08 kit errors go back to the resume session once (block), not again while the hook is already continuing', async () => {
    const errors = [{ file: '가이드.md', where: '프로필 표', message: '프로필 이름을 찾지 못했습니다' }];
    const app = await fakeApp({ ok: true, unchanged: false, kitId: 18, errorCount: 1, errors });
    const p = project(app.url);
    const r = await run(p.config, { hook: STOP });
    const out = JSON.parse(r.stdout) as { decision: string; reason: string };
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('가이드.md');
    expect(out.reason).toContain('프로필 이름을 찾지 못했습니다');

    writeFileSync(join(p.root, '기본', '가이드.md'), '# 가이드 고침');
    const again = await run(p.config, { hook: { ...STOP, stop_hook_active: true } });
    const out2 = JSON.parse(again.stdout) as Record<string, unknown>;
    expect(out2.decision).toBeUndefined();
    expect(String(out2.systemMessage)).toContain('오류');
  });

  test('TC-RS-09 app not running: tells the user, keeps state so the next run retries', async () => {
    const p = project('http://127.0.0.1:1'); // 아무도 없는 포트
    const r = await run(p.config, { hook: STOP });
    expect(r.code).toBe(0);
    expect((JSON.parse(r.stdout) as { systemMessage: string }).systemMessage).toContain('연결하지 못해');
    expect(existsSync(p.state)).toBe(false);

    const app = await fakeApp();
    const cfg = JSON.parse(readFileSync(p.config, 'utf8')) as Record<string, unknown>;
    writeFileSync(p.config, JSON.stringify({ ...cfg, app: app.url }));
    await run(p.config, { hook: STOP });
    expect(app.got.length).toBe(3);
  });

  test('TC-RS-10 refuses an app address that is not this PC', async () => {
    const p = project('http://evil.example:3939');
    const r = await run(p.config, { hook: STOP });
    expect(r.code).toBe(0);
    expect((JSON.parse(r.stdout) as { systemMessage: string }).systemMessage).toContain('127.0.0.1');
  });

  test('manual run prints plain text; --dry-run sends nothing and keeps no state', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    const dry = await run(p.config, { args: ['--dry-run'] });
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('가상_이력서.pdf');
    expect(app.got).toHaveLength(0);
    expect(existsSync(p.state)).toBe(false);

    const manual = await run(p.config);
    expect(manual.code).toBe(0);
    expect(() => JSON.parse(manual.stdout)).toThrow();
    expect(manual.stdout).toContain('키트');
  });

  test('TC-RS-13 confirm mode: the hook asks once per set of changes, a manual run sends', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    const cfg = JSON.parse(readFileSync(p.config, 'utf8')) as Record<string, unknown>;
    writeFileSync(p.config, JSON.stringify({ ...cfg, confirm: true }));

    // 처음: 보내지 않고, 사용자에게 물어보라고 이력서 세션에 돌려준다(보낼 명령 포함)
    const first = await run(p.config, { hook: STOP });
    expect(app.got).toHaveLength(0);
    const ask = JSON.parse(first.stdout) as { decision: string; reason: string };
    expect(ask.decision).toBe('block');
    expect(ask.reason).toContain('보낼까요');
    expect(ask.reason).toContain('가상_이력서.pdf');
    expect(ask.reason).toContain(`--config ${p.config.replaceAll('\\', '/')}`);

    // 같은 변경 묶음이면 다시 묻지 않는다(사용자가 "아직"이라고 한 경우), 훅이 이어 가는 중에도 묻지 않는다
    expect((await run(p.config, { hook: STOP })).stdout).toBe('');
    writeFileSync(join(p.root, '기본', '가이드.md'), '# 가이드 v2');
    expect((await run(p.config, { hook: { ...STOP, stop_hook_active: true } })).stdout).toBe('');
    // 변경이 더 생기면 그것까지 묶어 다시 묻는다
    const again = JSON.parse((await run(p.config, { hook: STOP })).stdout) as { decision: string };
    expect(again.decision).toBe('block');
    expect(app.got).toHaveLength(0);

    // "보내"라고 하면 이력서 세션이 손으로 실행 → 보내고, 그다음 훅은 조용하다
    const manual = await run(p.config);
    expect(manual.code).toBe(0);
    expect(app.got.map((g) => g.path).sort()).toEqual(['/api/documents', '/api/documents', '/api/kit']);
    expect((await run(p.config, { hook: STOP })).stdout).toBe('');
  });

  test('a missing kit file is reported and nothing of the kit is sent', async () => {
    const app = await fakeApp();
    const p = project(app.url);
    const cfg = JSON.parse(readFileSync(p.config, 'utf8')) as { kit: { path: string; as: string }[] };
    cfg.kit.push({ path: '기본/없는파일.md', as: '없는파일.md' });
    writeFileSync(p.config, JSON.stringify(cfg));
    const r = await run(p.config, { hook: STOP });
    expect((JSON.parse(r.stdout) as { systemMessage: string }).systemMessage).toContain('없는파일.md');
    expect(app.got.filter((g) => g.path === '/api/kit')).toHaveLength(0);
  });
});
