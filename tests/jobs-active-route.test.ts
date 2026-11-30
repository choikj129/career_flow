import { makeTmpDir } from './helpers/tmp';
import { describe, expect, test, vi } from 'vitest';

vi.mock('next/server', () => ({ connection: async () => {} }));

describe('GET /api/jobs/active (TC-TAILOR-ACTIVE)', () => {
  test('links tailoring jobs to the tailored tab, research to the company tab, analysis jobs to the posting', async () => {
    process.env.CAREER_FLOW_DATA_DIR = makeTmpDir('cf-active-');
    const { getDb, runMigrations } = await import('@/lib/db/client');
    const db = getDb();
    runMigrations(db);
    const { enqueueJob } = await import('@/lib/ai/queue');
    const { aiJobs } = await import('@/lib/db/schema');
    const { registerPosting, deletePosting } = await import('@/lib/postings/repo');
    const { GET } = await import('@/app/api/jobs/active/route');
    const posting = () => registerPosting({ pastedText: `가상 공고 ${Math.random()}` }, db).postingId;
    const href = async () => (await (await GET()).json()).href;

    const none = await (await GET()).json();
    expect(none).toEqual({ running: 0, queued: 0, href: null });

    db.delete(aiJobs).run();
    const p1 = posting();
    expect(await href()).toBe(`/postings/${p1}`); // 등록이 넣은 분석 작업

    db.delete(aiJobs).run();
    const p2 = posting();
    db.delete(aiJobs).run();
    enqueueJob('tailor_resume', { postingId: p2, revisionId: 1 }, db);
    expect(await href()).toBe(`/postings/${p2}?tab=tailored`);
    db.delete(aiJobs).run();
    enqueueJob('revise_tailored', { postingId: p2, request: '가상' }, db);
    expect(await href()).toBe(`/postings/${p2}?tab=tailored`);

    // 기업 조사(D-35): 기업 정보 탭으로, 공고가 지워졌으면 연결하지 않는다
    db.delete(aiJobs).run();
    enqueueJob('research_company', { companyId: 1, postingId: p2 }, db);
    expect(await href()).toBe(`/postings/${p2}?tab=company`);
    deletePosting(p2, db);
    expect(await href()).toBeNull();
  });
});
