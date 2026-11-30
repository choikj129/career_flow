import Link from "next/link";
import { describeJobFailure } from "@/lib/ai/job-messages";
import { listActiveJobs } from "@/lib/ai/queue";
import { CompanyResearch, type CompanyResearchResult } from "@/lib/ai/tasks/research-schemas";
import { formatDateTime } from "@/lib/domain/dates";
import { isHttpUrl } from "@/lib/domain/normalize";
import { getLatestCompanyResearch, isResearchStale, latestResearchJob, RESEARCH_STALE_DAYS } from "@/lib/research/repo";
import { JobStatus } from "../../_components/JobStatus";
import { ResearchButton } from "./ResearchButton";

const UNKNOWN = "확인하지 못함";
const known = (s: string | null | undefined): s is string => s != null && s.trim() !== "" && s.trim() !== UNKNOWN;

function ExtLink({ url, children }: { url: string; children: React.ReactNode }) {
  return isHttpUrl(url) ? (
    <a href={url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}>
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="sec">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

const keepAll = { wordBreak: "keep-all", overflowWrap: "anywhere" } as const;

/** 조사 결과 본문. 확인하지 못한 항목은 한 줄로만 표시한다. */
function ResearchView({ r }: { r: CompanyResearchResult }) {
  const none = <p className="muted small">{UNKNOWN}</p>;
  return (
    <div className="two" data-testid="company-research">
      <div style={keepAll}>
        <div className="card" style={{ padding: "18px 22px" }}>
          <div className="mini-h" style={{ marginTop: 0 }}>회사 개요</div>
          <p style={{ margin: "4px 0 0" }}>{known(r.overview) ? r.overview : UNKNOWN}</p>
        </div>

        <Section title="인재상·핵심가치">
          {known(r.talent.summary) || r.talent.values.length > 0 ? (
            <>
              {known(r.talent.summary) && <p style={{ margin: "0 0 8px" }}>{r.talent.summary}</p>}
              {r.talent.values.length > 0 && (
                <ul className="points">
                  {r.talent.values.map((v, i) => (
                    <li className="good" key={i}>
                      {v}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            none
          )}
        </Section>

        <Section title="최근 기사">
          {r.recentNews.length > 0 ? (
            <ul className="points">
              {r.recentNews.map((n, i) => (
                <li key={i}>
                  <ExtLink url={n.url}>{n.title}</ExtLink>
                  {n.date && <span className="muted small nw"> · {n.date}</span>}
                  <span className="ev">{n.summary}</span>
                </li>
              ))}
            </ul>
          ) : (
            none
          )}
        </Section>

        <Section title="조직문화·일하는 방식">
          {r.culture.length > 0 ? (
            <ul className="mini-list" style={{ fontSize: 15 }}>
              {r.culture.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : (
            none
          )}
        </Section>

        {r.notes.length > 0 && (
          <Section title="지원 전에 알아 둘 점">
            <ul className="mini-list" style={{ fontSize: 15 }}>
              {r.notes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      <aside className="card" style={{ padding: "16px 20px", ...keepAll }}>
        <div className="mini-h" style={{ marginTop: 0 }}>규모·투자</div>
        <p className="small" style={{ margin: 0 }}>{known(r.size) ? r.size : UNKNOWN}</p>
        <div className="mini-h">서비스·제품</div>
        {r.products.length > 0 ? (
          <ul className="mini-list">
            {r.products.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>{UNKNOWN}</p>
        )}
        <div className="mini-h">기술 스택</div>
        {r.techStack.length > 0 ? (
          <div className="pill-row" style={{ gap: 6 }}>
            {r.techStack.map((t, i) => (
              <span className="chip" key={i}>
                {t}
              </span>
            ))}
          </div>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>{UNKNOWN}</p>
        )}
        {r.techBlog.length > 0 && (
          <>
            <div className="mini-h">기술 블로그</div>
            <ul className="mini-list">
              {r.techBlog.map((b, i) => (
                <li key={i}>
                  <ExtLink url={b.url}>{b.title}</ExtLink>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="mini-h">출처</div>
        {r.sources.length > 0 ? (
          <ul className="mini-list" data-testid="research-sources">
            {r.sources.map((s, i) => (
              <li key={i}>
                <ExtLink url={s.url}>{s.title || s.url}</ExtLink>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>없음</p>
        )}
      </aside>
    </div>
  );
}

/** 공고 상세 [기업 정보] 탭(D-35). 회사마다 저장된 최신 조사 결과와 진행·실패 상태. */
export function CompanyTab({ postingId, companyId, companyName }: { postingId: number; companyId: number | null; companyName: string }) {
  if (companyId == null) {
    return (
      <div className="card empty-hint">
        <h3>분석이 끝나면 기업 정보를 조사합니다.</h3>
        <p className="muted">회사가 정해진 뒤 웹 검색으로 인재상·최근 기사 등을 찾아 여기에 보여 줍니다.</p>
      </div>
    );
  }
  const research = getLatestCompanyResearch(companyId);
  const job = latestResearchJob(companyId);
  const active = job != null && (job.status === "queued" || job.status === "running");
  // 실패 표시는 마지막 조사 결과보다 나중에 실패한 작업이 있을 때만
  const failed = !active && job?.status === "failed" && (!research || research.jobId < job.id);
  const failure = failed && job ? describeJobFailure(job, job.type) : null;
  const parsed = research ? CompanyResearch.safeParse(research.result) : null;
  const stale = research ? isResearchStale(research.createdAt) : false;

  return (
    <>
      <div className="toolbar" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <span className="muted small" data-testid="research-basis">
          {research
            ? `${companyName} · ${formatDateTime(research.createdAt)} 조사 · 웹에서 찾은 내용이라 틀릴 수 있으니 출처를 확인하세요`
            : `${companyName} · 아직 조사하지 않았습니다`}
        </span>
        {research && (
          <span style={{ marginLeft: "auto" }}>
            <ResearchButton postingId={postingId} label="다시 조사" small disabled={active} />
          </span>
        )}
      </div>
      {stale && !active && (
        <div className="notice warn" style={{ margin: "0 0 16px" }}>
          조사한 지 {RESEARCH_STALE_DAYS}일이 지났습니다. 다음 분석 때 다시 조사하거나 [다시 조사]를 누르세요.
        </div>
      )}
      {active && job && (
        <div style={{ marginBottom: 20 }}>
          <JobStatus
            jobId={job.id}
            type="research_company"
            initial={{
              status: job.status,
              startedAt: job.startedAt,
              createdAt: job.createdAt,
              queuePosition: job.status === "queued" ? listActiveJobs().filter((j) => j.id < job.id).length + 1 : null,
            }}
          />
        </div>
      )}
      {failure && (
        <div className="fail-card" style={{ marginBottom: 20 }} role="alert">
          <h3>기업 조사에 실패했습니다</h3>
          <p style={{ margin: 0 }}>{failure.message}</p>
          {failure.settingsLink && (
            <p className="small" style={{ margin: "8px 0 0" }}>
              <Link href="/settings">설정으로 이동</Link>
            </p>
          )}
          {failure.detail && (
            <details style={{ marginTop: 8 }}>
              <summary style={{ margin: 0, fontWeight: 600 }}>원문 보기</summary>
              <pre>{failure.detail}</pre>
            </details>
          )}
          <div style={{ marginTop: 14 }}>
            <ResearchButton postingId={postingId} label="다시 시도" />
          </div>
        </div>
      )}
      {parsed?.success ? (
        <ResearchView r={parsed.data} />
      ) : research ? (
        <div className="fail-card">
          <h3>저장된 조사 결과를 읽을 수 없습니다.</h3>
          <ResearchButton postingId={postingId} label="다시 조사" />
        </div>
      ) : (
        !active &&
        !failure && (
          <div className="card empty-hint">
            <h3>기업 정보가 아직 없습니다.</h3>
            <p className="muted">웹 검색으로 인재상, 최근 기사, 사업·규모, 기술 스택 등을 찾습니다(보통 2~6분).</p>
            <div style={{ marginTop: 12 }}>
              <ResearchButton postingId={postingId} label="조사하기" primary />
            </div>
          </div>
        )
      )}
    </>
  );
}
