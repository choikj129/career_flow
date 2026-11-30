import { beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ uploadsDir: '' }));
vi.mock('@/lib/config', async (orig) => {
  const mod = (await orig()) as { config: Record<string, unknown> };
  return {
    ...mod,
    config: new Proxy(mod.config, { get: (t, k) => (k === 'uploadsDir' ? h.uploadsDir : t[k as string]) }),
  };
});
vi.mock('@/lib/extract/extract-posting', () => ({
  extractPostingText: vi.fn(async () => ({ text: '공고 본문...', title: 't' })),
}));

import { makeTestDb } from './helpers/db';
import { makeTmpDir } from './helpers/tmp';
import { emptyResume } from '@/lib/resume/schema';
import { saveResumeVersion } from '@/lib/resume/repo';
import { getPosting, registerPosting } from '@/lib/postings/repo';
import { findOrCreateCompany, mergeCompanies } from '@/lib/companies/repo';
import { getJob, JOB_TIMEOUT_MS, latestJobFor } from '@/lib/ai/queue';
import { handlers } from '@/lib/ai/tasks';
import type { AiRunRequest, AiRunResult, AiRunner } from '@/lib/ai/runner';
import type { AnalysisResult } from '@/lib/ai/tasks/schemas';
import { CompanyResearch, sanitizeResearch, type CompanyResearchResult } from '@/lib/ai/tasks/research-schemas';
import {
  RESEARCH_STALE_DAYS,
  enqueueCompanyResearch,
  enqueueCompanyResearchIfNeeded,
  getLatestCompanyResearch,
  getResearchState,
  isResearchStale,
  latestResearchJob,
  saveCompanyResearch,
} from '@/lib/research/repo';
import type { Db } from '@/lib/db/client';

const ANALYSIS: AnalysisResult = {
  posting: {
    companyDisplayName: '가상테크',
    companyLegalName: '(주)가상테크',
    companyAliases: [],
    positionTitle: '백엔드 개발자',
    experienceRequirement: null,
    employmentType: null,
    location: null,
    deadline: null,
    salary: null,
    responsibilities: [],
    requirements: [],
    preferred: [],
    techStack: [],
  },
  fit: { score: 70, breakdown: [{ category: 'requirements', score: 70, reason: '근거' }] },
  strengths: [],
  gaps: [],
  preferenceMismatches: [],
  tailoringAdvice: '조언',
};

const RESEARCH: CompanyResearchResult = {
  overview: '가상 결제 서비스를 만드는 회사',
  products: ['가상페이'],
  size: '직원 약 200명, 시리즈 C',
  talent: { summary: '주도적으로 문제를 푸는 사람', values: ['주도성', '정직'] },
  recentNews: [{ title: '가상테크 시리즈 C 투자', date: '2026-10-01', summary: '300억 투자 유치', url: 'https://news.example.com/a' }],
  techStack: ['Kotlin', 'Spring'],
  techBlog: [{ title: '가상테크 기술 블로그', url: 'https://tech.example.com' }],
  culture: ['자율 출퇴근'],
  notes: ['결제 도메인 경험을 강조'],
  sources: [{ title: '회사 소개', url: 'https://example.com/about' }],
};

class FakeRunner implements AiRunner {
  reqs: AiRunRequest[] = [];
  constructor(private output: unknown) {}
  get lastReq() {
    return this.reqs[this.reqs.length - 1];
  }
  async run(req: AiRunRequest): Promise<AiRunResult> {
    this.reqs.push(req);
    return { output: this.output, sessionId: 'sess-r', usage: {}, durationMs: 1 };
  }
}

const workDir = () => makeTmpDir('cf-work-');

beforeEach(() => {
  h.uploadsDir = makeTmpDir('cf-uploads-');
});

/** 본문을 붙여 공고를 등록하고 분석까지 돌린다. 회사가 정해진 공고 id를 돌려준다. */
async function analyzed(db: Db, text = '가상테크 결제 백엔드 공고') {
  saveResumeVersion({ ...emptyResume(), summary: '요약' }, undefined, db);
  const reg = registerPosting({ pastedText: text }, db);
  await handlers.analyze_posting({ jobId: reg.jobId!, payload: { postingId: reg.postingId }, runner: new FakeRunner(ANALYSIS), workDir: workDir(), db });
  const companyId = getPosting(reg.postingId, db)!.companyId!;
  return { postingId: reg.postingId, companyId };
}

const researchJob = (db: Db, companyId: number) =>
  latestJobFor('research_company', (p) => p?.companyId === companyId, db, { statuses: ['queued', 'running'] });

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

test('TC-CR-01 analysis queues company research when the company has none', async () => {
  const db = makeTestDb();
  const { postingId, companyId } = await analyzed(db);
  const job = researchJob(db, companyId);
  expect(job).toBeDefined();
  expect(job!.payload).toEqual({ companyId, postingId });
});

test('TC-CR-01 no research job when research is fresh, one when older than the stale days', async () => {
  const db = makeTestDb();
  const companyId = findOrCreateCompany({ displayName: '가상테크', legalName: '(주)가상테크' }, db);
  const seedJob = enqueueCompanyResearch(companyId, null, db);
  saveCompanyResearch(companyId, seedJob, RESEARCH, db, daysAgo(RESEARCH_STALE_DAYS - 1));
  // 시드 작업은 끝난 것으로 둔다
  db.$client.prepare("update ai_jobs set status='succeeded' where id=?").run(seedJob);
  expect(enqueueCompanyResearchIfNeeded(companyId, 1, db)).toBeNull();

  saveCompanyResearch(companyId, seedJob, RESEARCH, db, daysAgo(RESEARCH_STALE_DAYS + 1));
  db.$client.prepare('delete from company_research where created_at > ?').run(daysAgo(RESEARCH_STALE_DAYS + 0.5));
  const id = enqueueCompanyResearchIfNeeded(companyId, 1, db);
  expect(id).not.toBeNull();
  expect(getJob(id!, db)!.type).toBe('research_company');
});

test('TC-CR-01 no second research job while one is queued or running', async () => {
  const db = makeTestDb();
  const companyId = findOrCreateCompany({ displayName: '가상테크' }, db);
  expect(enqueueCompanyResearchIfNeeded(companyId, 1, db)).not.toBeNull();
  expect(enqueueCompanyResearchIfNeeded(companyId, 2, db)).toBeNull();
});

test('TC-CR-06 manual research refuses while one is active', () => {
  const db = makeTestDb();
  const companyId = findOrCreateCompany({ displayName: '가상테크' }, db);
  enqueueCompanyResearch(companyId, 1, db);
  expect(() => enqueueCompanyResearch(companyId, 1, db)).toThrow('이미 기업 조사가 진행 중입니다');
});

test('isResearchStale uses the stale days', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  expect(isResearchStale('2026-11-01T12:00:00Z', now)).toBe(false); // 29일
  expect(isResearchStale('2026-10-31T12:00:00Z', now)).toBe(false); // 정확히 30일: "30일을 넘었을 때만"
  expect(isResearchStale('2026-10-30T11:00:00Z', now)).toBe(true); // 31일 넘음
  expect(isResearchStale('잘못된 값', now)).toBe(true); // 읽을 수 없으면 다시 조사
});

test('TC-CR-01 failed analysis queues no research; re-analysis with fresh research queues none', async () => {
  const db = makeTestDb();
  saveResumeVersion({ ...emptyResume(), summary: '요약' }, undefined, db);
  const reg = registerPosting({ pastedText: '가상테크 공고' }, db);
  await expect(
    handlers.analyze_posting({ jobId: reg.jobId!, payload: { postingId: reg.postingId }, runner: new FakeRunner({ bad: true }), workDir: workDir(), db }),
  ).rejects.toThrow();
  expect(latestJobFor('research_company', () => true, db)).toBeUndefined();

  const { postingId, companyId } = await analyzed(db);
  const job = researchJob(db, companyId)!;
  db.$client.prepare("update ai_jobs set status='succeeded' where id=?").run(job.id);
  saveCompanyResearch(companyId, job.id, RESEARCH, db);
  await handlers.analyze_posting({ jobId: job.id, payload: { postingId }, runner: new FakeRunner(ANALYSIS), workDir: workDir(), db });
  expect(researchJob(db, companyId)).toBeUndefined();
});

test('getResearchState: active / failed after the last result / fresh', () => {
  const db = makeTestDb();
  const companyId = findOrCreateCompany({ displayName: '가상테크' }, db);
  expect(getResearchState(companyId, db)).toMatchObject({ research: undefined, active: false, failed: false });
  const j1 = enqueueCompanyResearch(companyId, null, db);
  expect(getResearchState(companyId, db).active).toBe(true);
  db.$client.prepare("update ai_jobs set status='succeeded' where id=?").run(j1);
  saveCompanyResearch(companyId, j1, RESEARCH, db);
  const j2 = enqueueCompanyResearch(companyId, null, db);
  db.$client.prepare("update ai_jobs set status='failed', error_kind='cli' where id=?").run(j2);
  const s = getResearchState(companyId, db);
  expect(s).toMatchObject({ active: false, failed: true });
  expect(s.research?.jobId).toBe(j1);
  expect(s.job?.id).toBe(j2);
});

test('research jobs are found by company in SQL, not only among the latest 200', () => {
  const db = makeTestDb();
  const old = findOrCreateCompany({ displayName: '오래된회사' }, db);
  const oldJob = enqueueCompanyResearch(old, null, db);
  db.$client.prepare("update ai_jobs set status='failed' where id=?").run(oldJob);
  for (let i = 0; i < 205; i++) {
    const c = findOrCreateCompany({ displayName: `가상회사${i}` }, db);
    const j = enqueueCompanyResearch(c, null, db);
    db.$client.prepare("update ai_jobs set status='succeeded' where id=?").run(j);
  }
  expect(latestResearchJob(old, db)?.id).toBe(oldJob);
});

test('TC-CR-02 research job uses web tools only, 10 min timeout, sonnet, and saves the result', async () => {
  const db = makeTestDb();
  const { postingId, companyId } = await analyzed(db, '가상테크 결제 백엔드 공고 본문 QWE');
  const job = researchJob(db, companyId)!;
  const runner = new FakeRunner(RESEARCH);
  const out = await handlers.research_company({ jobId: job.id, payload: { companyId, postingId }, runner, workDir: workDir(), db });
  expect(runner.lastReq.tools).toEqual(['WebSearch', 'WebFetch']);
  expect(runner.lastReq.timeoutMs).toBe(JOB_TIMEOUT_MS.research_company);
  expect(JOB_TIMEOUT_MS.research_company).toBe(600_000);
  expect(runner.lastReq.model).toBe('sonnet');
  expect(runner.lastReq.prompt).toContain('가상테크');
  expect(runner.lastReq.prompt).toContain('(주)가상테크');
  expect(runner.lastReq.prompt).toContain('공고 본문 QWE');
  const saved = getLatestCompanyResearch(companyId, db)!;
  expect(saved.jobId).toBe(job.id);
  expect(saved.result.talent.values).toEqual(['주도성', '정직']);
  expect(out.result).toEqual({ companyId });
});

test('TC-CR-02 research job fails when the company is gone', async () => {
  const db = makeTestDb();
  await expect(
    handlers.research_company({ jobId: 1, payload: { companyId: 999, postingId: null }, runner: new FakeRunner(RESEARCH), workDir: workDir(), db }),
  ).rejects.toThrow('회사를 찾을 수 없습니다');
});

test('TC-CR-03 sanitizeResearch keeps only http(s) links and removes duplicates', () => {
  const dirty: CompanyResearchResult = {
    ...RESEARCH,
    recentNews: [
      { title: 'ok', date: null, summary: 's', url: 'https://a.example.com/1' },
      { title: 'bad', date: null, summary: 's', url: 'javascript:alert(1)' },
    ],
    techBlog: [
      { title: 'b', url: 'https://b.example.com' },
      { title: 'b2', url: 'https://b.example.com' },
      { title: 'x', url: 'file:///c:/x' },
    ],
    sources: [
      { title: 's', url: 'https://s.example.com' },
      { title: 's dup', url: 'https://s.example.com' },
      { title: 'ftp', url: 'ftp://s.example.com' },
    ],
  };
  const clean = sanitizeResearch(dirty);
  expect(clean.recentNews.map((n) => n.title)).toEqual(['ok']);
  expect(clean.techBlog).toEqual([{ title: 'b', url: 'https://b.example.com' }]);
  expect(clean.sources).toEqual([{ title: 's', url: 'https://s.example.com' }]);
});

test('TC-CR-04 sparse research output passes the schema', () => {
  const sparse = {
    overview: '확인하지 못함',
    products: [],
    size: null,
    talent: { summary: '확인하지 못함', values: [] },
    recentNews: [],
    techStack: [],
    techBlog: [],
    culture: [],
    notes: [],
    sources: [],
  };
  expect(() => CompanyResearch.parse(sparse)).not.toThrow();
});

test('TC-CR-05 merging companies moves research and queued research jobs to the kept company', () => {
  const db = makeTestDb();
  const keep = findOrCreateCompany({ displayName: '가상테크' }, db);
  const remove = findOrCreateCompany({ displayName: '가상테크놀로지' }, db);
  const jobId = enqueueCompanyResearch(remove, null, db);
  saveCompanyResearch(remove, jobId, RESEARCH, db);
  mergeCompanies(keep, remove, db);
  expect(getLatestCompanyResearch(keep, db)?.result.overview).toBe(RESEARCH.overview);
  expect((getJob(jobId, db)!.payload as { companyId: number }).companyId).toBe(keep);
});
