import { test, expect, tc } from './support/fixtures';
import { expectError, expectList } from './support/schemas';

test.describe('Listing payments', () => {
  test('TC-32 The list shows newest first, with limit and has_more', tc('TC-32'), async ({ api }) => {
    const created = [];
    for (let i = 0; i < 3; i++) created.push(await api.payment({ amount: 1000 + i }));
    const newestFirst = created.map((p) => p.id).reverse();

    const all = await expectList(await api.listPayments());
    expect(all.data.map((p) => p.id)).toEqual(newestFirst);
    expect(all.has_more).toBe(false);

    const two = await expectList(await api.listPayments({ limit: 2 }));
    expect(two.data.map((p) => p.id)).toEqual(newestFirst.slice(0, 2));
    expect(two.has_more).toBe(true);
  });

  test('TC-33 Paging with starting_after visits every payment exactly once', tc('TC-33'), async ({ api }) => {
    const created = [];
    for (let i = 0; i < 7; i++) created.push((await api.payment()).id);

    const seen: string[] = [];
    const pageSizes: number[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await expectList(await api.listPayments({ limit: 3, ...(after ? { starting_after: after } : {}) }));
      seen.push(...page.data.map((p) => p.id));
      pageSizes.push(page.data.length);
      if (!page.has_more) break;
      after = page.data[page.data.length - 1].id;
    }
    expect(pageSizes).toEqual([3, 3, 1]);
    expect(seen).toEqual([...created].reverse());

    await expectError(await api.listPayments({ starting_after: 'pay_doesnotexist0000' }), 400, 'resource_missing', 'starting_after');
  });

  test('TC-34 An invalid limit is rejected', tc('TC-34'), async ({ api }) => {
    for (const limit of ['0', '101', 'abc', '2.5', '-1']) {
      await expectError(await api.listPayments({ limit }), 400, 'parameter_invalid', 'limit');
    }
    for (const limit of [1, 100]) await expectList(await api.listPayments({ limit }));
  });
});
