import { afterEach, expect, test, vi } from 'vitest';
import { budget, budgetAction } from '#lib/panels/budget/data.server.ts';
import { parse } from '#lib/panels/budget/parse.ts';

afterEach(() => void vi.useRealTimers());

test('a typed line', () => {
	expect(parse('12.50 Food lunch with friends')).toEqual({ op: 'spend', name: 'food', cents: 1250, note: 'lunch with friends' });
	expect(parse('Limit food 200')).toEqual({ op: 'limit', name: 'food', cents: 20000, note: '' });
	expect(parse('goal wheels 0')).toMatchObject({ op: 'goal', cents: 0 });
	const cents = (s: string) => parse(`${s} food`)?.cents;
	expect(['12', '12.5', '12,05', '$12.50', '12.50$', '-5', '0.29'].map(cents)).toEqual([1200, 1250, 1205, 1250, 1250, -500, 29]);
	for (const bad of ['', '12.50', 'food 12.50', '0 food', '1.234 food', '1e3 food', 'limit food', 'limit food -5', 'limit food 200 more']) expect(parse(bad), bad).toBeNull();
});

test('limits start over on the 1st, goals keep adding up', async () => {
	vi.useFakeTimers({ now: new Date(2026, 10, 30, 23, 59), toFake: ['Date'] });
	const type = (text: string) => budgetAction({ text });
	for (const line of ['limit food 200', 'goal wheels 2000', '50 food', '300 wheels']) await type(line);
	vi.setSystemTime(new Date(2026, 11, 1, 0, 1));
	await type('12.50 food lunch');
	const b = await type('300 wheels');
	expect(b.limits).toEqual([{ name: 'food', goal: 0, amount: 20000, done: 1250 }]);
	expect(b.goals).toEqual([{ name: 'wheels', goal: 1, amount: 200000, done: 60000 }]);
	expect(b.entries.map((e) => [e.day, e.cents, e.name, e.note])).toEqual([['2026-12-01', 30000, 'wheels', ''], ['2026-12-01', 1250, 'food', 'lunch']]);

	expect((await budgetAction({ op: 'drop', id: b.entries[1].id })).limits[0].done).toBe(0);
	await expect(type('5 fod')).rejects.toThrow('no fod yet');
	await expect(type('goal food 5')).rejects.toThrow('already a limit');
	await expect(type('nonsense')).rejects.toThrow('try 12.50 food lunch');
	expect((await type('goal wheels 0')).goals).toEqual([]);
	await type('goal wheels 1500');
	expect((await budget()).goals[0].done).toBe(60000);
});
