#!/usr/bin/env node
// 이력서 프로젝트의 서류를 Career Flow 앱에 반영한다(D-36). 작업 기록: docs/work/resume-sync.md
//
// 이력서 프로젝트 쪽에서 실행한다(앱은 그 폴더를 읽지 않는다, D-31).
//   - Claude Code Stop 훅: 이력서 세션의 응답이 끝날 때마다. 표준입력으로 훅 JSON을 받고, 결과를 훅 JSON으로 출력한다.
//   - 손으로: node scripts/sync-resume-docs.mjs --config <설정 파일> [--dry-run]
//
// 마지막으로 보낸 내용(sha256)과 비교해 바뀐 것만 보낸다. 안 바뀌었으면 아무것도 출력하지 않는다.
// Node 내장 기능만 쓴다(훅마다 실행되므로 빠르게 끝나야 한다).
import { createHash } from 'node:crypto';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const DOC_KINDS = new Set(['resume', 'career', 'portfolio']);
const REQUEST_TIMEOUT_MS = 15_000;
/** 훅 제한 시간(60초) 안에 끝내기 위한 전체 마감. 넘으면 남은 것은 다음 실행에 보낸다 */
const TOTAL_BUDGET_MS = 45_000;
/** 표준입력(훅 JSON)을 기다리는 시간. 손으로 실행할 때 파이프가 닫히지 않아도 멈추지 않게 */
const STDIN_WAIT_MS = 2_000;
const deadline = Date.now() + TOTAL_BUDGET_MS;

class ConnectError extends Error {}

function parseArgs(argv) {
  const out = { config: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--config') out.config = argv[++i];
    else if (argv[i] === '--dry-run') out.dryRun = true;
  }
  return out;
}

async function readHookInput() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  const read = (async () => {
    for await (const c of process.stdin) chunks.push(c);
  })();
  let timer;
  await Promise.race([read, new Promise((ok) => (timer = setTimeout(ok, STDIN_WAIT_MS)))]);
  clearTimeout(timer);
  process.stdin.pause();
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && typeof v.hook_event_name === 'string' ? v : null;
  } catch {
    return null;
  }
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** 파일 수정일의 로컬 날짜 YYYY-MM-DD */
function localDate(mtime) {
  const p = (n) => String(n).padStart(2, '0');
  return `${mtime.getFullYear()}-${p(mtime.getMonth() + 1)}-${p(mtime.getDate())}`;
}

function loadConfig(path) {
  const cfg = JSON.parse(readFileSync(path, 'utf8'));
  const app = new URL(cfg.app ?? 'http://127.0.0.1:3939');
  if (app.protocol !== 'http:' || !LOCAL_HOSTS.has(app.hostname)) {
    throw new Error('앱 주소는 이 PC(127.0.0.1 또는 localhost)만 쓸 수 있습니다');
  }
  const configDir = dirname(resolve(path));
  const root = cfg.root ? resolve(configDir, cfg.root) : resolve(configDir, '..');
  const kit = (cfg.kit ?? []).map((k) => ({ path: String(k.path), as: String(k.as ?? basename(k.path)) }));
  const documents = (cfg.documents ?? []).map((d) => {
    if (!DOC_KINDS.has(d.kind)) throw new Error(`서류 종류가 잘못됐습니다: ${d.kind}`);
    return { path: String(d.path), kind: d.kind };
  });
  return {
    app: app.origin,
    root,
    kit,
    documents,
    confirm: cfg.confirm === true,
    configPath: resolve(path),
    statePath: resolve(configDir, 'career-flow-sync.state.json'),
  };
}

function loadState(path) {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8'));
    return { kit: s.kit ?? {}, documents: s.documents ?? {}, askedFor: s.askedFor ?? null };
  } catch {
    return { kit: {}, documents: {}, askedFor: null };
  }
}

/** 이력서 세션이 그대로 실행할 보내기 명령(경로는 / 로, 권한 규칙과 같은 모양) */
function sendCommand(cfg) {
  const script = fileURLToPath(import.meta.url).replaceAll('\\', '/');
  return `node ${script} --config ${cfg.configPath.replaceAll('\\', '/')}`;
}

function saveState(path, state) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

async function post(url, form) {
  const left = deadline - Date.now();
  if (left <= 1_000) throw new ConnectError('시간이 모자라 일부만 보냈습니다. 나머지는 다음 응답이 끝날 때 보냅니다.');
  let res;
  try {
    res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left)) });
  } catch {
    throw new ConnectError('Career Flow 앱에 연결하지 못해 서류를 보내지 못했습니다. 앱을 켠 뒤 다음 응답이 끝나면 다시 보냅니다.');
  }
  let body;
  try {
    body = await res.json();
  } catch {
    body = { ok: false, error: `응답을 읽지 못했습니다(HTTP ${res.status})` };
  }
  return body;
}

async function sync(cfg, { dryRun, hook }) {
  const state = loadState(cfg.statePath);
  const notes = []; // 사용자에게 보일 결과
  let kitErrors = null; // 이력서 세션이 고쳐야 할 키트 오류

  // 키트: 하나라도 바뀌면 전부 함께 올린다(앱이 묶음으로 읽는다)
  const kitFiles = [];
  const missing = [];
  for (const k of cfg.kit) {
    try {
      const data = readFileSync(resolve(cfg.root, k.path));
      kitFiles.push({ ...k, data, hash: sha256(data) });
    } catch {
      missing.push(k.path);
    }
  }
  const kitChanged =
    missing.length === 0 &&
    kitFiles.length > 0 &&
    (kitFiles.some((f) => state.kit[f.as] !== f.hash) || Object.keys(state.kit).length !== kitFiles.length);
  if (missing.length > 0) notes.push(`키트 파일을 찾지 못해 키트를 올리지 않았습니다: ${missing.join(', ')}`);

  // 서류 PDF: 바뀐 것만
  const docs = [];
  for (const d of cfg.documents) {
    const full = resolve(cfg.root, d.path);
    try {
      const data = readFileSync(full);
      const hash = sha256(data);
      if (state.documents[d.path] !== hash) docs.push({ ...d, data, hash, date: localDate(statSync(full).mtime) });
    } catch {
      notes.push(`서류 파일을 찾지 못했습니다: ${d.path}`);
    }
  }

  const plan = [];
  if (kitChanged) plan.push(`키트 ${kitFiles.length}개 올림: ${kitFiles.map((f) => f.as).join(', ')}`);
  for (const d of docs) plan.push(`서류 ${d.kind} ${d.date}: ${d.path}`);

  if (dryRun) {
    return { notes: [...(plan.length ? plan : ['보낼 것 없음']), ...notes], kitErrors: null, failed: false, dry: true };
  }

  // 묻는 모드(confirm): 훅은 보내지 않고, 이 변경 묶음에 대해 한 번만 "보낼지 물어보라"고 이력서 세션에 돌려준다
  if (cfg.confirm && hook) {
    if (plan.length === 0) return { notes, kitErrors: null, failed: false };
    const pendingKey = sha256(
      JSON.stringify([kitChanged ? kitFiles.map((f) => [f.as, f.hash]) : null, docs.map((d) => [d.path, d.hash])]),
    );
    if (hook.stop_hook_active || state.askedFor === pendingKey) return { notes: [], kitErrors: null, failed: false };
    state.askedFor = pendingKey;
    saveState(cfg.statePath, state);
    return { notes: [], kitErrors: null, failed: false, ask: { plan, command: sendCommand(cfg) } };
  }

  let failed = missing.length > 0;
  let progressed = false; // 하나라도 보냈는지(연결이 끊겨도 그만큼은 상태에 남긴다)
  try {
    if (kitChanged) {
      const form = new FormData();
      for (const f of kitFiles) form.append('files', new Blob([f.data]), f.as);
      const r = await post(`${cfg.app}/api/kit`, form);
      if (!r.ok) {
        failed = true;
        notes.push(`키트를 올리지 못했습니다: ${r.error}`);
      } else {
        state.kit = Object.fromEntries(kitFiles.map((f) => [f.as, f.hash]));
        progressed = true;
        if (r.unchanged) notes.push('키트: 앱의 최신 키트와 같아 그대로 둠');
        else if (r.errorCount > 0) {
          kitErrors = { count: r.errorCount, errors: r.errors ?? [] };
          notes.push(`키트를 올렸지만 읽기 오류 ${r.errorCount}개(앱은 오류 없는 이전 키트를 계속 씀)`);
        } else notes.push(`키트(새 버전 ${r.kitId})`);
      }
    }
    for (const d of docs) {
      const form = new FormData();
      form.append('kind', d.kind);
      form.append('date', d.date);
      form.append('file', new Blob([d.data], { type: 'application/pdf' }), basename(d.path));
      const r = await post(`${cfg.app}/api/documents`, form);
      if (!r.ok) {
        failed = true;
        notes.push(`${d.path}를 보내지 못했습니다: ${r.error}`);
      } else {
        state.documents[d.path] = d.hash;
        progressed = true;
        notes.push(`${r.fileName}${r.replaced ? '(같은 날짜 파일 바꿈)' : ''}`);
      }
    }
  } catch (e) {
    if (!(e instanceof ConnectError)) throw e;
    if (progressed) saveState(cfg.statePath, state); // 그 전에 성공한 것은 남긴다(다시 보내지 않게)
    return { notes: [...notes, e.message], kitErrors, failed: true };
  }
  if (kitChanged || docs.length > 0) {
    state.askedFor = null; // 보냈으니 다음 변경부터 다시 묻는다
    saveState(cfg.statePath, state);
  }
  return { notes, kitErrors, failed };
}

function kitErrorText(k, confirm) {
  const lines = k.errors.map((e) => `- ${e.file} · ${e.where}: ${e.message}`);
  const more = k.count > k.errors.length ? [`- 외 ${k.count - k.errors.length}개`] : [];
  return [
    `Career Flow 서류 키트를 올렸지만 읽기 오류가 ${k.count}개 있습니다(앱은 오류 없는 이전 키트를 계속 씁니다).`,
    confirm ? '아래를 고친 뒤 같은 보내기 명령을 다시 실행하세요.' : '아래를 고치면 응답이 끝날 때 자동으로 다시 올립니다.',
    ...lines,
    ...more,
  ].join('\n');
}

function askText(ask) {
  return [
    'Career Flow 앱에 아직 보내지 않은 서류 변경이 있습니다.',
    ...ask.plan.map((p) => `- ${p}`),
    '이번 서류 작업이 끝났다면 사용자에게 "Career Flow 앱에 지금 보낼까요?"라고 물어보세요(고칠 것이 남았으면 묻지 말고 작업을 이어 가세요).',
    `보내라고 하면 이 명령을 그대로 실행하세요: ${ask.command}`,
    '아직이라고 하면 보내지 않습니다. 이 변경으로는 다시 묻지 않고, 서류가 더 바뀌면 그것까지 묶어 다시 묻습니다.',
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const hook = await readHookInput();
  const emit = (obj) => process.stdout.write(JSON.stringify(obj));

  let result;
  let cfg;
  try {
    if (!args.config) throw new Error('--config <설정 파일>을 주세요');
    cfg = loadConfig(args.config);
    result = await sync(cfg, { ...args, hook });
  } catch (e) {
    const msg = `Career Flow 서류 동기화 실패: ${e instanceof Error ? e.message : String(e)}`;
    if (hook) emit({ systemMessage: msg });
    else console.error(msg);
    process.exit(hook ? 0 : 1); // 훅 실패가 이력서 세션을 막지 않게
  }

  if (!hook) {
    if (result.kitErrors) result.notes.push(kitErrorText(result.kitErrors, cfg.confirm));
    console.log(result.notes.length ? result.notes.join('\n') : '바뀐 서류 없음');
    process.exit(result.failed ? 1 : 0);
  }
  // 훅: 묻는 모드면 보낼지 물어보라고 돌려준다(변경 묶음마다 한 번)
  if (result.ask) {
    emit({ decision: 'block', reason: askText(result.ask) });
  } else if (result.kitErrors && !hook.stop_hook_active) {
    // 키트 오류는 이력서 세션이 고치도록 한 번만 돌려준다(이미 훅 때문에 이어 가는 중이면 사용자에게만 알림)
    emit({ decision: 'block', reason: kitErrorText(result.kitErrors, cfg.confirm) });
  } else if (result.notes.length > 0) {
    emit({ systemMessage: `Career Flow에 반영: ${result.notes.join(' · ')}` });
  }
  process.exit(0);
}

main();
