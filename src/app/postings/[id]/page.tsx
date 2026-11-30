import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { describeJobFailure } from "@/lib/ai/job-messages";
import { latestJobFor, listActiveJobs } from "@/lib/ai/queue";
import { AnalysisResult } from "@/lib/ai/tasks/schemas";
import {
  getApplication,
  getApplicationForPosting,
  getPriorApplications,
  listApplicationsForPosting,
  listStatusEvents,
} from "@/lib/applications/repo";
import { getCompany, getCompanyUsage } from "@/lib/companies/repo";
import { formatDateTime } from "@/lib/domain/dates";
import { docExistence } from "@/lib/documents/folder";
import { isHttpUrl } from "@/lib/domain/normalize";
import { getLatestAnalysis, getPosting, listAnalyses, listSiteNotes } from "@/lib/postings/repo";
import { getLatestResume, getResumeVersion } from "@/lib/resume/repo";
import { AnalysisView } from "../../_components/AnalysisView";
import { DuplicateBanner, type PriorApplication } from "../../_components/DuplicateBanner";
import { JobStatus } from "../../_components/JobStatus";
import { SiteBadge } from "../../_components/SiteBadge";
import { StatusBadge } from "../../_components/StatusBadge";
import { sortEventsAscending } from "@/lib/applications/event-order";
import { StatusHistory } from "../../_components/StatusHistory";
import { SubmittedDocs } from "../../_components/SubmittedDocs";
import { resumeDisplay, resumeLabel } from "@/lib/applications/submitted";
import { activeTailorJob, latestTailorJob } from "@/lib/tailored/repo";
import { TailoredTab } from "./TailoredTab";
import { listRevisionLabels } from "@/lib/tailored/repo";
import { getLatestCompanyResearch, latestResearchJob } from "@/lib/research/repo";
import { ApplyForm } from "./ApplyForm";
import { CompanyTab } from "./CompanyTab";
import { CompanyLink } from "./CompanyLink";
import { EditPostingInfo } from "./EditPostingInfo";
import { DeletePostingButton } from "./DeletePostingButton";
import { NotesForm } from "./NotesForm";
import { PasteForm } from "./PasteForm";
import { FolderNotice } from "./FolderNotice";
import { RecordActions } from "./RecordActions";
import { RetryButton } from "./RetryButton";
import { StatusChange } from "./StatusChange";

type Tab = "analysis" | "company" | "tailored" | "raw" | "record";
const TAB_LABELS: Record<Tab, string> = { analysis: "분석", company: "기업 정보", tailored: "맞춤 이력서", raw: "공고 원문", record: "지원 기록" };
const TABS = Object.keys(TAB_LABELS) as Tab[];

export default function PostingPage(props: PageProps<"/postings/[id]">) {
  return (
    <Suspense fallback={<main className="page muted">불러오는 중…</main>}>
      <PostingDetail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

async function PostingDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/postings/[id]">["params"];
  searchParams: PageProps<"/postings/[id]">["searchParams"];
}) {
  await connection();
  const { id } = await params;
  const sp = await searchParams;
  const postingId = Number(id);
  const posting = Number.isInteger(postingId) ? getPosting(postingId) : undefined;
  if (!posting) notFound();

  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: Tab = (TABS as string[]).includes(rawTab ?? "") ? (rawTab as Tab) : "analysis";
  const rawA = Array.isArray(sp.a) ? sp.a[0] : sp.a;

  const company = posting.companyId != null ? getCompany(posting.companyId) : undefined;
  const application = getApplicationForPosting(postingId); // 최신 기록
  const job = latestJobFor("analyze_posting", () => true, undefined, { postingId });
  const jobActive = job != null && (job.status === "queued" || job.status === "running");
  const jobFailed = job?.status === "failed";
  const siteNotes = listSiteNotes();

  const prior: PriorApplication[] = company
    ? getPriorApplications(company.id, { excludePostingId: postingId }).flatMap((p) => {
        const full = getApplication(p.id);
        return full
          ? [
              {
                id: full.id,
                postingId: full.postingId,
                positionTitle: full.positionTitle,
                site: full.site,
                siteNote: full.siteNote,
                appliedAt: full.appliedAt,
                status: full.status,
                interviewRound: full.interviewRound,
              },
            ]
          : [];
      })
    : [];

  const analyzed = getLatestAnalysis(postingId) != null;
  const tailorActive = activeTailorJob(postingId) != null;
  const tailorFailed = !tailorActive && latestTailorJob(postingId)?.status === "failed";
  const researchJob = company ? latestResearchJob(company.id) : undefined;
  const researchActive = researchJob != null && (researchJob.status === "queued" || researchJob.status === "running");
  const researchFailed =
    researchJob?.status === "failed" && company != null && (getLatestCompanyResearch(company.id)?.jobId ?? 0) < researchJob.id;
  const tabHref = (t: Tab) => `/postings/${postingId}${t === "analysis" ? "" : `?tab=${t}`}`;
  const title =
    posting.positionTitle ?? (analyzed ? "(포지션 미상)" : jobActive ? "분석 중인 공고" : "아직 분석되지 않은 공고");

  return (
    <main className="page">
      <div className="crumb">
        <Link href="/">지원 기록</Link> / {company?.displayName ?? "분석 후 표시"}
      </div>
      <div className="p-head">
        <div>
          <div className="p-co">
            {company?.displayName ?? "분석 후 표시"}
            <EditPostingInfo
              postingId={postingId}
              companyName={company?.displayName ?? ""}
              positionTitle={posting.positionTitle ?? ""}
              hasApplication={application != null}
            />
            {company && (
              <CompanyLink postingId={postingId} company={{ ...company, ...getCompanyUsage(company.id) }} />
            )}
          </div>
          <h1>{title}</h1>
          <div className="p-meta">
            <SiteBadge site={posting.site} note={posting.siteNote} large />
            {analyzed && <span>{posting.deadline ? `마감 ${posting.deadline}` : "상시 채용"}</span>}
            <span>{formatDateTime(posting.createdAt).split(" ").slice(0, 2).join(" ")} 등록</span>
            {posting.url && isHttpUrl(posting.url) && (
              <a href={posting.url} target="_blank" rel="noopener noreferrer">
                원본 공고 열기 ↗
              </a>
            )}
          </div>
        </div>
        <div className="p-actions">
          {application ? (
            <div className="p-state">
              <StatusBadge status={application.status} round={application.interviewRound} />
              <span className="muted small nw">{application.appliedAt}</span>
              <SiteBadge site={application.site} note={application.siteNote} />
              <StatusChange
                applicationId={application.id}
                status={application.status}
                round={application.interviewRound}
              />
              <ApplyForm
                postingId={postingId}
                defaultSite={posting.site}
                defaultSiteNote={posting.siteNote}
                siteNotes={siteNotes}
                label="다시 지원 완료"
                secondary
              />
            </div>
          ) : (
            <>
              <DeletePostingButton postingId={postingId} />
              <ApplyForm
                postingId={postingId}
                defaultSite={posting.site}
                defaultSiteNote={posting.siteNote}
                siteNotes={siteNotes}
                disabledHint={posting.companyId == null ? "분석이 끝난 뒤 누를 수 있습니다" : undefined}
              />
            </>
          )}
        </div>
      </div>

      <DuplicateBanner prior={prior} />
      <FolderNotice postingId={postingId} companyName={company?.displayName ?? "회사 이름"} />

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <Link key={t} role="tab" aria-selected={tab === t} href={tabHref(t)} scroll={false} replace>
            {TAB_LABELS[t]}
            {t === "analysis" && jobActive && <span className="dot-flag" title="분석 중">…</span>}
            {t === "analysis" && !jobActive && jobFailed && <span className="dot-flag" title="분석 실패">!</span>}
            {t === "company" && researchActive && <span className="dot-flag" title="기업 조사 중">…</span>}
            {t === "company" && researchFailed && <span className="dot-flag" title="기업 조사 실패">!</span>}
            {t === "tailored" && tailorActive &&<span className="dot-flag" title="맞춤 작업 중">…</span>}
            {t === "tailored" && tailorFailed && <span className="dot-flag" title="맞춤 작업 실패">!</span>}
          </Link>
        ))}
      </div>

      <section style={{ paddingTop: 24 }} role="tabpanel">
        {tab === "analysis" && (
          <AnalysisTab
            postingId={postingId}
            url={posting.url}
            selectedId={rawA ? Number(rawA) : undefined}
            job={job}
            jobActive={jobActive}
            jobFailed={jobFailed}
          />
        )}
        {tab === "company" && (
          <CompanyTab postingId={postingId} companyId={company?.id ?? null} companyName={company?.displayName ?? ""} />
        )}
        {tab === "tailored" && <TailoredTab postingId={postingId} />}
        {tab === "raw" && <RawTab posting={posting} />}
        {tab === "record" && (
          <RecordTab
            postingId={postingId}
            siteNotes={siteNotes}
            defaultSite={posting.site}
            defaultSiteNote={posting.siteNote}
            companyReady={posting.companyId != null}
            companyName={company?.displayName ?? ""}
            positionTitle={posting.positionTitle ?? ""}
          />
        )}
      </section>
    </main>
  );
}

async function AnalysisTab({
  postingId,
  url,
  selectedId,
  job,
  jobActive,
  jobFailed,
}: {
  postingId: number;
  url: string | null;
  selectedId: number | undefined;
  job: ReturnType<typeof latestJobFor>;
  jobActive: boolean;
  jobFailed: boolean;
}) {
  const all = listAnalyses(postingId);
  const latest = all[0];
  const shown = (selectedId != null ? all.find((a) => a.id === selectedId) : undefined) ?? latest;
  const failure = jobFailed && job ? describeJobFailure(job, job.type) : null;

  let body: React.ReactNode = null;
  if (shown) {
    const parsed = AnalysisResult.safeParse(shown.result);
    const version = getResumeVersion(shown.resumeVersionId);
    const currentResume = getLatestResume();
    const isLatest = shown.id === latest.id;
    const stale =
      isLatest && version && currentResume && currentResume.versionNo > version.versionNo
        ? `기본 이력서가 v${currentResume.versionNo}로 바뀌었습니다. 다시 분석하면 반영됩니다`
        : undefined;
    const history = (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>분석 기록</h3>
          <RetryButton postingId={postingId} label="다시 분석" small disabled={jobActive} />
        </div>
        <ul className="history">
          {all.map((a) => {
            const v = getResumeVersion(a.resumeVersionId);
            const label = `${formatDateTime(a.createdAt)}${v ? `, v${v.versionNo}` : ""}`;
            return (
              <li key={a.id}>
                {a.id === shown.id ? (
                  <b>{label}</b>
                ) : (
                  <Link href={`/postings/${postingId}?a=${a.id}`} replace scroll={false}>
                    {label}
                  </Link>
                )}
                <span className={a.id === shown.id ? "" : "muted"}>
                  {a.id === shown.id ? <b>{a.fitScore}점</b> : `${a.fitScore}점`}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
    body = parsed.success ? (
      <>
        {!isLatest && (
          <div className="notice info" style={{ marginBottom: 16 }}>
            <span>이전 분석 결과입니다(읽기 전용).</span>
            <Link href={`/postings/${postingId}`} replace scroll={false}>
              최신 결과 보기
            </Link>
          </div>
        )}
        <AnalysisView
          result={parsed.data}
          basis={`${version ? `기본 이력서 v${version.versionNo} 기준 · ` : ""}${formatDateTime(shown.createdAt)} 분석`}
          staleNote={stale}
          aside={history}
          tailoredHref={`/postings/${postingId}?tab=tailored`}
          action={isLatest ? <RetryButton postingId={postingId} label="다시 분석" small disabled={jobActive} /> : undefined}
        />
      </>
    ) : (
      <div className="fail-card">
        <h3>저장된 분석 결과를 읽을 수 없습니다.</h3>
        <RetryButton postingId={postingId} label="다시 분석" />
      </div>
    );
  } else if (!jobActive && !failure) {
    body = (
      <div className="card empty-hint">
        <h3>분석 결과가 없습니다.</h3>
        <div style={{ marginTop: 12 }}>
          <RetryButton postingId={postingId} label="분석하기" />
        </div>
      </div>
    );
  }

  return (
    <>
      {jobActive && job && (
        <div style={{ marginBottom: shown ? 20 : 0 }}>
          <JobStatus
            jobId={job.id}
            type={job.type}
            initial={{
              status: job.status,
              startedAt: job.startedAt,
              createdAt: job.createdAt,
              queuePosition:
                job.status === "queued" ? listActiveJobs().filter((j) => j.id < job.id).length + 1 : null,
            }}
          />
        </div>
      )}
      {failure && (
        <div className="fail-card" style={{ marginBottom: shown ? 20 : 0 }} role="alert">
          <h3>분석에 실패했습니다</h3>
          <p style={{ margin: 0 }}>{failure.message}</p>
          {failure.kind === "extract_failed" && <PasteGuide url={url} />}
          {failure.settingsLink && (
            <p className="small" style={{ margin: "8px 0 0" }}>
              <Link href="/settings">설정으로 이동</Link>
            </p>
          )}
          {failure.detail && failure.kind !== "extract_failed" && (
            <details style={{ marginTop: 8 }}>
              <summary style={{ margin: 0, fontWeight: 600 }}>원문 보기</summary>
              <pre>{failure.detail}</pre>
            </details>
          )}
          {failure.canPaste ? (
            <PasteForm postingId={postingId} />
          ) : (
            <div style={{ marginTop: 14 }}>
              <RetryButton postingId={postingId} />
            </div>
          )}
        </div>
      )}
      {body}
    </>
  );
}

/**
 * 링크로 본문을 읽지 못했을 때(D-08). 붙여넣기가 기본 흐름이다.
 * [공고 페이지 열기]는 사용자의 브라우저가 연다. 앱은 그 페이지에 접속하지 않는다.
 */
function PasteGuide({ url }: { url: string | null }) {
  return (
    <div data-testid="paste-guide" style={{ margin: "14px 0 4px" }}>
      <p style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
        이 사이트는 자동으로 읽을 수 없습니다. 공고 페이지에서 본문을 복사해 붙여넣어 주세요.
      </p>
      {url && isHttpUrl(url) && (
        <p style={{ margin: "12px 0 0" }}>
          <a className="btn primary" href={url} target="_blank" rel="noopener noreferrer">
            공고 페이지 열기 ↗
          </a>
        </p>
      )}
      <ol style={{ margin: "12px 0 0", paddingLeft: 20 }}>
        <li>공고 페이지를 엽니다.</li>
        <li>Ctrl+A, Ctrl+C로 본문을 복사합니다.</li>
        <li>아래에 붙여넣습니다.</li>
      </ol>
    </div>
  );
}

function RawTab({ posting }: { posting: NonNullable<ReturnType<typeof getPosting>> }) {
  const how =
    posting.rawTextSource === "extracted"
      ? "자동으로 읽음"
      : posting.rawTextSource === "pasted"
        ? "직접 붙여넣음"
        : posting.rawTextSource === "bookmarklet"
          ? "북마크 버튼으로 가져옴"
          : "아직 읽지 않음";
  const read = posting.fetchedAt ? `${formatDateTime(posting.fetchedAt)} ${how}` : how;
  return (
    <>
      <div className="toolbar">
        <span className="muted small">
          {posting.url ? `${posting.url} · ` : "링크 없음 · "}
          {read}
        </span>
      </div>
      <div className="card rawtext" style={{ marginTop: 14 }}>
        {posting.rawText?.trim() ? posting.rawText : "아직 읽은 본문이 없습니다."}
      </div>
      <details style={{ marginTop: 14 }}>
        <summary style={{ margin: 0 }}>본문 다시 붙여넣기</summary>
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          자동으로 읽은 내용이 엉망일 때 본문을 바꾸고 다시 분석합니다.
        </p>
        <PasteForm postingId={posting.id} buttonLabel="이 내용으로 다시 분석" />
      </details>
    </>
  );
}

async function RecordTab({
  postingId,
  siteNotes,
  defaultSite,
  defaultSiteNote,
  companyReady,
  companyName,
  positionTitle,
}: {
  postingId: number;
  siteNotes: string[];
  defaultSite: Parameters<typeof ApplyForm>[0]["defaultSite"];
  defaultSiteNote: string | null;
  companyReady: boolean;
  companyName: string;
  positionTitle: string;
}) {
  const records = listApplicationsForPosting(postingId); // 최신순
  if (records.length === 0) {
    return (
      <div className="card" style={{ padding: 40, textAlign: "center" }}>
        <h3 style={{ fontSize: 18 }}>아직 지원하지 않은 공고입니다.</h3>
        <p className="muted">실제 사이트에서 지원한 뒤 기록하세요.</p>
        <ApplyForm
          postingId={postingId}
          defaultSite={defaultSite}
          defaultSiteNote={defaultSiteNote}
          siteNotes={siteNotes}
          disabledHint={companyReady ? undefined : "분석이 끝난 뒤 누를 수 있습니다"}
        />
      </div>
    );
  }
  const multi = records.length > 1;
  const revisionLabels = listRevisionLabels();
  return (
    <>
      {records.map((app, i) => (
        <section key={app.id} data-testid={`record-${app.id}`} style={i > 0 ? { marginTop: 36 } : undefined}>
          {multi && (
            <h2 style={{ fontSize: 16, margin: "0 0 10px" }}>
              {i === 0 ? "최근 지원" : "이전 지원"} · {app.appliedAt}
            </h2>
          )}
          <RecordItem app={app} companyName={companyName} positionTitle={positionTitle} siteNotes={siteNotes} revisionLabels={revisionLabels} />
        </section>
      ))}
    </>
  );
}

function RecordItem({
  app,
  companyName,
  positionTitle,
  siteNotes,
  revisionLabels,
}: {
  revisionLabels: ReturnType<typeof listRevisionLabels>;
  app: NonNullable<ReturnType<typeof getApplication>>;
  companyName: string;
  positionTitle: string;
  siteNotes: string[];
}) {
  const events = sortEventsAscending(listStatusEvents(app.id), app.appliedAt).reverse();
  const sr = app.submittedResume;
  const resumeNo = sr.kind === "base" ? (getResumeVersion(sr.versionId)?.versionNo ?? null) : null;
  const rev = sr.kind === "tailored" ? revisionLabels.get(sr.tailoredRevisionId) : undefined;
  const resumeShown = resumeDisplay(sr, { revNo: rev?.revNo, versionNo: resumeNo });
  const resumeText = resumeLabel(sr, app.submittedDocs, { revNo: rev?.revNo, profile: rev?.profileId, profileName: rev?.profileName, versionNo: resumeNo }, "long");
  return (
    <>
      <div className="card" style={{ padding: "18px 22px", display: "flex", gap: 32, flexWrap: "wrap" }}>
        <span>
          <span className="muted small">지원일</span>
          <br />
          <b className="nw">{app.appliedAt}</b>
        </span>
        <span>
          <span className="muted small">사이트</span>
          <br />
          <SiteBadge site={app.site} note={app.siteNote} large />
        </span>
        <span>
          <span className="muted small">제출한 이력서</span>
          <br />
          <b>{resumeText ?? "모름"}</b>
        </span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <RecordActions
            record={{
              applicationId: app.id,
              companyName,
              positionTitle: app.positionTitle || positionTitle,
              site: app.site,
              siteNote: app.siteNote,
              appliedAt: app.appliedAt,
              postingId: app.postingId ?? undefined,
            }}
            siteNotes={siteNotes}
          />
        </span>
      </div>
      {(app.submittedDocs || resumeShown) && (
        <div className="card" style={{ padding: "14px 22px", marginTop: 12 }}>
          <SubmittedDocs docs={app.submittedDocs} exists={docExistence(app.submittedDocs)} resume={resumeShown} />
        </div>
      )}
      <h2 style={{ fontSize: 18, margin: "24px 0 10px" }}>진행 기록</h2>
      <div className="card" style={{ padding: "4px 18px" }}>
        <StatusHistory events={events} />
      </div>
      <div className="card" style={{ padding: "16px 20px", marginTop: 16 }}>
        <NotesForm applicationId={app.id} initial={app.notes ?? ""} />
      </div>
    </>
  );
}
