import { desc, eq } from 'drizzle-orm';
import { getDb, type Db } from '@/lib/db/client';
import { companyResearch } from '@/lib/db/schema';
import { enqueueJob, latestJobFor, type JobSummary } from '@/lib/ai/queue';
import type { CompanyResearchResult } from '@/lib/ai/tasks/research-schemas';

/** 마지막 조사가 이 날짜 수보다 오래되면 다음 분석 때 다시 조사한다(D-35). */
export const RESEARCH_STALE_DAYS = 30;

export type CompanyResearchRow = typeof companyResearch.$inferSelect;

/** 순수 함수. 조사 시각이 RESEARCH_STALE_DAYS보다 오래됐는지. 시각을 읽을 수 없으면 오래된 것으로 본다(다시 조사). */
export function isResearchStale(createdAt: string, now: Date = new Date()): boolean {
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return true;
  return now.getTime() - t > RESEARCH_STALE_DAYS * 86_400_000;
}

export function saveCompanyResearch(
  companyId: number,
  jobId: number,
  result: CompanyResearchResult,
  db: Db = getDb(),
  createdAt: string = new Date().toISOString(),
): number {
  return db.insert(companyResearch).values({ companyId, jobId, result, createdAt }).returning({ id: companyResearch.id }).get().id;
}

export function getLatestCompanyResearch(companyId: number, db: Db = getDb()): CompanyResearchRow | undefined {
  return db
    .select()
    .from(companyResearch)
    .where(eq(companyResearch.companyId, companyId))
    .orderBy(desc(companyResearch.createdAt), desc(companyResearch.id))
    .limit(1)
    .get();
}

/** 그 회사의 가장 최근 조사 작업(상태 무관). 회사로 SQL에서 거르므로 다른 회사 작업이 많아도 찾는다. */
export function latestResearchJob(companyId: number, db: Db = getDb()): JobSummary | undefined {
  return latestJobFor('research_company', () => true, db, { companyId });
}

/** 그 회사의 대기·실행 중 조사 작업. */
export function activeResearchJob(companyId: number, db: Db = getDb()): JobSummary | undefined {
  return latestJobFor('research_company', () => true, db, { companyId, statuses: ['queued', 'running'] });
}

export type ResearchState = {
  research: CompanyResearchRow | undefined;
  job: JobSummary | undefined;
  /** 조사 작업이 대기·실행 중 */
  active: boolean;
  /** 마지막 조사 결과보다 나중 작업이 실패함(결과가 없으면 마지막 작업 실패) */
  failed: boolean;
};

/** 공고 상세의 탭 표시(…, !)와 기업 정보 탭이 함께 쓰는 조사 상태. 조회 2번. */
export function getResearchState(companyId: number, db: Db = getDb()): ResearchState {
  const research = getLatestCompanyResearch(companyId, db);
  const job = latestResearchJob(companyId, db);
  const active = job != null && (job.status === 'queued' || job.status === 'running');
  const failed = !active && job?.status === 'failed' && (!research || research.jobId < job.id);
  return { research, job, active, failed };
}

/** 수동 조사([조사하기]·[다시 조사]). 진행 중이면 거절한다. postingId는 진행 표시를 이어 줄 공고. */
export function enqueueCompanyResearch(companyId: number, postingId: number | null, db: Db = getDb()): number {
  if (activeResearchJob(companyId, db)) throw new Error('이미 기업 조사가 진행 중입니다.');
  return enqueueJob('research_company', { companyId, postingId }, db);
}

/**
 * 분석 뒤 자동 조사: 조사 결과가 없거나 RESEARCH_STALE_DAYS가 지났고, 진행 중인 조사가 없을 때만 넣는다.
 * 넣었으면 작업 번호, 아니면 null.
 */
export function enqueueCompanyResearchIfNeeded(
  companyId: number,
  postingId: number | null,
  db: Db = getDb(),
  now: Date = new Date(),
): number | null {
  if (activeResearchJob(companyId, db)) return null;
  const latest = getLatestCompanyResearch(companyId, db);
  if (latest && !isResearchStale(latest.createdAt, now)) return null;
  return enqueueJob('research_company', { companyId, postingId }, db);
}
