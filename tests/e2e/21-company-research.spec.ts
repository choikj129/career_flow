// 기업 정보 조사(D-35): 분석 뒤 회사별 자동 조사, [기업 정보] 탭 표시, 같은 회사 재사용, [다시 조사], 폭별 넘침.
import { expect, test, type Page } from '@playwright/test';
import { fakeCalls, registerByPaste, setFake, toast, waitAnalyzed } from './helpers';

const body = (position: string) => ['회사명: 조사테스트', `포지션: ${position}`, '적합도: 66'].join('\n') + '\n주요업무\n- 결제 서버 개발';
const researchCalls = () => fakeCalls('seeded').filter((c) => c.kind === 'research_company');

async function openCompanyTab(page: Page, id: number) {
  await page.goto(`/postings/${id}?tab=company`);
  await expect(page.getByTestId('company-research')).toBeVisible({ timeout: 30_000 });
}

test.afterAll(() => setFake('seeded', {}));

test.describe.serial('기업 정보 조사', () => {
  let first = 0;
  let second = 0;

  test('TC-CR-07 분석 뒤 자동 조사, 기업 정보 탭에 인재상·기사·출처 표시, 이상한 링크는 걸러짐', async ({ page }) => {
    setFake('seeded', {});
    const before = researchCalls().length;
    first = await registerByPaste(page, body('결제 서버'));
    await waitAnalyzed(page);
    await openCompanyTab(page, first);

    const view = page.getByTestId('company-research');
    await expect(view).toContainText('조사테스트는 결제 플랫폼을 만드는 가상의 회사다.');
    await expect(view).toContainText('주도성');
    await expect(view).toContainText('투명한 소통');
    await expect(view.getByRole('link', { name: '조사테스트, 시리즈 C 투자 유치' })).toHaveAttribute('href', 'https://news.example.com/research-1');
    await expect(view).not.toContainText('잘못된 주소 기사');
    await expect(page.getByTestId('research-sources').getByRole('listitem')).toHaveCount(1);
    await expect(page.getByTestId('research-basis')).toContainText('조사');

    const calls = researchCalls();
    expect(calls.length).toBe(before + 1);
    expect(calls[calls.length - 1].tools).toBe('WebSearch,WebFetch');
    expect(calls[calls.length - 1].model).toBe('sonnet');
  });

  test('TC-CR-07 같은 회사의 다른 공고는 다시 조사하지 않고 같은 결과를 보여 준다', async ({ page }) => {
    const before = researchCalls().length;
    second = await registerByPaste(page, body('정산 서버'));
    await waitAnalyzed(page);
    await openCompanyTab(page, second);
    await expect(page.getByTestId('company-research')).toContainText('주도성');
    // 분석 직후 조사 작업이 들어갔다면 이미 돌았을 시간이 지나도 호출 수는 그대로다
    await page.waitForTimeout(1500);
    expect(researchCalls().length).toBe(before);
  });

  test('TC-CR-06 [다시 조사]를 누르면 다시 조사한다', async ({ page }) => {
    const before = researchCalls().length;
    await openCompanyTab(page, second);
    await page.getByRole('button', { name: '다시 조사' }).click();
    await toast(page, '기업 조사를 시작했습니다');
    await expect.poll(() => researchCalls().length, { timeout: 30_000 }).toBe(before + 1);
    await openCompanyTab(page, second);
    await expect(page.getByRole('button', { name: '다시 조사' })).toBeEnabled();
  });

  for (const width of [1024, 1240, 1440]) {
    test(`TC-CR-08 기업 정보 탭 ${width}px: 가로 넘침 없음, 한글 줄바꿈 keep-all`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openCompanyTab(page, first);
      const over = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(over).toBe(false);
      const wb = await page.getByTestId('company-research').locator('> div').first().evaluate((el) => getComputedStyle(el).wordBreak);
      expect(wb).toBe('keep-all');
      await expect(page.getByRole('tab', { name: /기업 정보/ })).toBeVisible();
    });
  }
});
