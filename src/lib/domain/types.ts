export type SiteId = 'remember' | 'wanted' | 'groupby' | 'jobkorea' | 'homepage' | 'other';
export const SITE_IDS: SiteId[] = ['remember', 'wanted', 'groupby', 'jobkorea', 'homepage', 'other'];
export const SITE_LABELS: Record<SiteId, string> = {
  remember: '리멤버',
  wanted: '원티드',
  groupby: '그룹바이',
  jobkorea: '잡코리아',
  homepage: '홈페이지 지원',
  other: '기타',
};

export type ApplicationStatus =
  | 'applied'
  | 'document_passed'
  | 'assignment'
  | 'interview'
  | 'final_passed'
  | 'rejected'
  | 'withdrawn';
export const APPLICATION_STATUSES: ApplicationStatus[] = [
  'applied', 'document_passed', 'assignment', 'interview', 'final_passed', 'rejected', 'withdrawn',
];
export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  applied: '지원',
  document_passed: '서류합격',
  assignment: '과제·코딩테스트',
  interview: '면접',
  final_passed: '최종합격',
  rejected: '불합격',
  withdrawn: '지원취소',
};

export type JobType = 'analyze_posting' | 'import_resume' | 'import_applications' | 'tailor_resume' | 'revise_tailored' | 'research_company';

/** 지원 기록의 제출 이력서. 맞춤본(tailored)·기본 서류 그대로(kit)·이력서 세션 맞춤본(session)·이력서 파일(file)·가져온 기록(imported)·예전 [지원 완료](base). */
export type SubmittedResume =
  | { kind: 'tailored'; tailoredRevisionId: number }
  | { kind: 'kit'; kitId: number; track: string; profileId: string; profileName: string }
  | { kind: 'session'; kitId: number; track: string; profileId: string; profileName: string; baseDate: string } // D-33 a: 이력서 세션에서 만든 맞춤본(파일은 저장하지 않는다). baseDate는 바탕 이력서 날짜(YYYY-MM-DD)
  | { kind: 'file' }
  | { kind: 'imported' }
  | { kind: 'base'; versionId: number };
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type AiErrorKind =
  | 'auth'
  | 'usage_limit'
  | 'timeout'
  | 'schema'
  | 'cli'
  | 'extract_failed'
  | 'interrupted';
