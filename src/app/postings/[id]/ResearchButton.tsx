"use client";

import { researchCompanyAction } from "@/app/_actions/postings";
import { useAction } from "@/app/_components/useAction";

/** 기업 정보 탭의 [조사하기]·[다시 조사]·[다시 시도]. 이 공고의 회사 조사 작업을 큐에 넣는다(D-35). */
export function ResearchButton({
  postingId,
  label,
  small,
  primary,
  disabled,
}: {
  postingId: number;
  label: string;
  small?: boolean;
  primary?: boolean;
  disabled?: boolean;
}) {
  const { pending, error, run } = useAction();
  return (
    <span>
      <button
        type="button"
        className={`btn${primary ? " primary" : ""}${small ? " sm" : ""}`}
        disabled={pending || disabled}
        onClick={() => run(() => researchCompanyAction(postingId))}
      >
        {label}
      </button>
      {error ? <span className="field-err"> {error}</span> : null}
    </span>
  );
}
