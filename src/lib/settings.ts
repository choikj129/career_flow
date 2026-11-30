import { eq } from 'drizzle-orm';
import { getDb, type Db } from '@/lib/db/client';
import { settings } from '@/lib/db/schema';
import type { JobType } from '@/lib/domain/types';

// 판단이 필요한 작업은 opus, 옮겨 적는 작업은 sonnet (docs/decisions.md D-05).
// 작업 종류를 추가할 때 이 표에도 추가한다.
export const DEFAULT_MODELS: Record<JobType, 'opus' | 'sonnet' | 'haiku'> = {
  analyze_posting: 'opus',
  import_resume: 'sonnet',
  import_applications: 'sonnet',
  tailor_resume: 'opus',
  revise_tailored: 'opus',
  research_company: 'sonnet', // 웹에서 찾아 정리하는 작업(D-35)
};

export function getModelFor(type: JobType, db: Db = getDb()): string {
  const row = db.select().from(settings).where(eq(settings.key, `model.${type}`)).get();
  return row?.value ?? DEFAULT_MODELS[type];
}

export function setModelFor(type: JobType, model: string, db: Db = getDb()): void {
  db.insert(settings)
    .values({ key: `model.${type}`, value: model })
    .onConflictDoUpdate({ target: settings.key, set: { value: model } })
    .run();
}

export function getSetting(key: string, db: Db = getDb()): string | undefined {
  return db.select().from(settings).where(eq(settings.key, key)).get()?.value;
}

export function setSetting(key: string, value: string, db: Db = getDb()): void {
  db.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run();
}

export const MODEL_CHOICES = ['opus', 'sonnet', 'haiku'] as const;
