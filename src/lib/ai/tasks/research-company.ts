import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { JOB_TIMEOUT_MS, type JobHandler } from '@/lib/ai/queue';
import { fence } from '@/lib/ai/fence';
import { renderPrompt } from '@/lib/ai/prompt';
import { AiError } from '@/lib/ai/runner';
import { getCompany, listCompanyKeys } from '@/lib/companies/repo';
import type { Db } from '@/lib/db/client';
import { postings } from '@/lib/db/schema';
import { todayLocal } from '@/lib/domain/dates';
import { getPosting } from '@/lib/postings/repo';
import { saveCompanyResearch } from '@/lib/research/repo';
import { getModelFor } from '@/lib/settings';
import { toCliJsonSchema } from './json-schema';
import { runValidated } from './run-validated';
import { CompanyResearch, sanitizeResearch } from './research-schemas';

/** 회사 확인용으로 넣는 공고 본문 길이 상한(글자). */
export const RESEARCH_POSTING_MAX_CHARS = 20_000;

/** 회사 확인용 공고 본문: 작업을 일으킨 공고, 없으면 그 회사의 가장 최근 공고. */
function postingTextFor(companyId: number, postingId: number | null, db: Db): string | null {
  const own = postingId != null ? getPosting(postingId, db) : undefined;
  if (own?.companyId === companyId && own.rawText?.trim()) return own.rawText;
  const other = db
    .select({ rawText: postings.rawText })
    .from(postings)
    .where(and(eq(postings.companyId, companyId), isNotNull(postings.rawText)))
    .orderBy(desc(postings.id))
    .limit(1)
    .get();
  return other?.rawText?.trim() ? other.rawText : null;
}

export const researchCompany: JobHandler = async ({ jobId, payload, runner, workDir, db }) => {
  const companyId = Number(payload?.companyId);
  const company = Number.isInteger(companyId) ? getCompany(companyId, db) : undefined;
  if (!company) throw new AiError('cli', '회사를 찾을 수 없습니다.');
  const postingId = payload?.postingId == null ? null : Number(payload.postingId);

  const text = postingTextFor(company.id, Number.isInteger(postingId) ? postingId : null, db);
  const aliases = listCompanyKeys(company.id, db)
    .filter((k) => k.kind === 'alias')
    .map((k) => k.key);
  const model = getModelFor('research_company', db);
  const prompt = renderPrompt('research-company', {
    today: todayLocal(),
    company_name: company.displayName,
    legal_name: company.legalName ?? '(모름)',
    aliases: aliases.length ? aliases.join(', ') : '(없음)',
    posting_text: text ? fence(text.slice(0, RESEARCH_POSTING_MAX_CHARS)) : '(공고 본문 없음)',
  });
  const { data, sessionId, usage } = await runValidated(
    runner,
    {
      prompt,
      jsonSchema: toCliJsonSchema(CompanyResearch),
      model,
      tools: ['WebSearch', 'WebFetch'],
      cwd: workDir,
      timeoutMs: JOB_TIMEOUT_MS.research_company,
    },
    CompanyResearch,
  );
  saveCompanyResearch(company.id, jobId, sanitizeResearch(data), db);
  return { result: { companyId: company.id }, sessionId, usage, model };
};
