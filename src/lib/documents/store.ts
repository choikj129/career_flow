import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '@/lib/config';
import { validDate } from '@/lib/domain/dates';
import { DOC_KINDS, docFileName, type DocKind } from './files';
import { resolveDocPath } from './folder';

// 서버 전용: 서류 PDF를 문서 폴더에 넣는다(D-36, 이력서 쪽 동기화 스크립트가 보낸 것).

/** 서류 PDF 한 개의 크기 상한 */
export const DOC_UPLOAD_MAX_BYTES = 30 * 1024 * 1024;

/**
 * `data/documents/<종류>/<라벨>_<YYYYMMDD>.pdf`로 저장한다. 같은 이름이 있으면 바꿔 쓴다(같은 날짜엔 한 파일).
 * 중간 파일에 쓴 뒤 이름을 바꿔, 읽는 쪽이 반쯤 쓴 파일을 보지 않게 한다.
 */
export function saveDocFile(
  kind: DocKind,
  date: string,
  data: Buffer,
  dir: string = config.documentsDir,
): { fileName: string; replaced: boolean } {
  if (!(DOC_KINDS as readonly string[]).includes(kind)) throw new Error('서류 종류는 resume·career·portfolio 중 하나입니다');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !validDate(date)) throw new Error('날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다');
  if (data.length > DOC_UPLOAD_MAX_BYTES) throw new Error('서류 파일은 30MB까지 받을 수 있습니다');
  if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('PDF 파일만 받을 수 있습니다');

  const fileName = docFileName(kind, date);
  const target = resolveDocPath(fileName, dir);
  if (!target) throw new Error('서류 파일 이름을 만들 수 없습니다');
  let replaced = false;
  try {
    replaced = statSync(target).isFile();
  } catch {
    replaced = false;
  }
  mkdirSync(join(dir, kind), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
  return { fileName, replaced };
}
