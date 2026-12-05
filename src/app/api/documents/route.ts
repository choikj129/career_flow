import { DOC_UPLOAD_MAX_BYTES, saveDocFile } from '@/lib/documents/store';
import type { DocKind } from '@/lib/documents/files';
import { isSameOrigin } from '@/lib/same-origin';

export type DocUploadResponse = { ok: true; fileName: string; replaced: boolean } | { ok: false; error: string };

const json = (body: DocUploadResponse, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * 서류 PDF 받기(multipart: kind, date, file). 이력서 프로젝트의 동기화 스크립트가 보낸다(D-36).
 * 앱은 이력서 폴더를 읽지 않고, 받은 파일만 문서 폴더에 넣는다(D-31).
 */
export async function POST(req: Request) {
  // 다른 사이트의 페이지가 이 주소로 파일을 보내지 못하게 한다
  if (!isSameOrigin(req)) return json({ ok: false, error: '허용되지 않는 요청입니다' }, 403);
  if (Number(req.headers.get('content-length') ?? 0) > DOC_UPLOAD_MAX_BYTES + 1024 * 1024) {
    return json({ ok: false, error: '서류 파일은 30MB까지 받을 수 있습니다' }, 413);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ ok: false, error: '파일을 읽을 수 없습니다' }, 400);
  }
  const kind = form.get('kind');
  const date = form.get('date');
  const file = form.get('file');
  if (typeof kind !== 'string' || typeof date !== 'string' || !(file instanceof File) || file.size === 0) {
    return json({ ok: false, error: 'kind·date·file을 보내세요' }, 400);
  }
  try {
    const saved = saveDocFile(kind as DocKind, date, Buffer.from(await file.arrayBuffer()));
    return json({ ok: true, ...saved });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 400);
  }
}
