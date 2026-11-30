import { z } from 'zod';
import { isHttpUrl } from '@/lib/domain/normalize';

// 이 파일은 화면(서버 컴포넌트)과 DB 스키마의 타입에서도 쓴다. DB·파일 모듈을 import하지 않는다.

const Source = z.object({ title: z.string(), url: z.string() });

/** 기업 조사 결과(D-35). 찾지 못한 내용은 "확인하지 못함"이나 빈 목록으로 온다. */
export const CompanyResearch = z.object({
  overview: z.string(), // 사업·하는 일 요약
  products: z.array(z.string()), // 주요 서비스·제품
  size: z.string().nullable(), // 인원·매출·투자 단계
  talent: z.object({
    summary: z.string(), // 인재상 요약
    values: z.array(z.string()), // 핵심가치·일하는 원칙
  }),
  recentNews: z.array(z.object({ title: z.string(), date: z.string().nullable(), summary: z.string(), url: z.string() })),
  techStack: z.array(z.string()),
  techBlog: z.array(Source),
  culture: z.array(z.string()), // 조직문화·일하는 방식·제도
  notes: z.array(z.string()), // 지원 전에 알아 둘 점
  sources: z.array(Source),
});
export type CompanyResearchResult = z.infer<typeof CompanyResearch>;

function dedupeLinks<T extends { url: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((s) => {
    if (!isHttpUrl(s.url) || seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  });
}

/** 저장 전에 링크를 거른다: http(s)만 남기고 같은 주소는 하나만. 기사는 주소가 이상하면 항목째 뺀다. */
export function sanitizeResearch(r: CompanyResearchResult): CompanyResearchResult {
  return {
    ...r,
    recentNews: r.recentNews.filter((n) => isHttpUrl(n.url)),
    techBlog: dedupeLinks(r.techBlog),
    sources: dedupeLinks(r.sources),
  };
}
