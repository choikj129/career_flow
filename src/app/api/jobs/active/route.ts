import { connection } from "next/server";
import { listActiveJobs } from "@/lib/ai/queue";
import { getPosting } from "@/lib/postings/repo";

export async function GET() {
  await connection();
  const jobs = listActiveJobs();
  const running = jobs.filter((j) => j.status === "running");
  const target = running[0] ?? jobs[0];
  const postingId = (target?.payload as { postingId?: number } | null)?.postingId;
  // 맞춤 이력서 작업(용어 맞추기·다듬기)은 맞춤 이력서 탭, 기업 조사는 기업 정보 탭으로 연결한다
  const tab =
    target?.type === "tailor_resume" || target?.type === "revise_tailored"
      ? "?tab=tailored"
      : target?.type === "research_company"
        ? "?tab=company"
        : "";
  return Response.json({
    running: running.length,
    queued: jobs.length - running.length,
    // 기업 조사는 공고를 지워도 계속 도므로 공고가 남아 있을 때만 연결한다
    href: postingId != null && getPosting(postingId) ? `/postings/${postingId}${tab}` : null,
  });
}
