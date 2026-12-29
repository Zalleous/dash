import { expect, test } from 'vitest';
import { budgetAction } from '#lib/panels/budget/data.server.ts';
import { parse, shop, statement } from '#lib/panels/budget/parse.ts';
import { split } from '#lib/panels/budget/plan.ts';

const file = (account: string, month: string, rows: string[]) => ({
	name: `${account}-monthly-statement-transactions-${account.replace(/\W/g, '')}1CAD-${month}-01.csv`,
	text: ['"date","transaction","description","amount","balance","currency"', ...rows.map((r) => `"${month}-${r.split('|').join('","')}","CAD"`)].join('\n')
});

test('a typed line', () => {
	expect(parse('Limit Food 12,5')).toEqual({ op: 'limit', name: 'food', amount: 1250 });
	expect(parse('share project 40%')).toEqual({ op: 'share', name: 'project', amount: 40 });
	expect(parse('goal emergency 0')).toEqual({ op: 'goal', name: 'emergency', amount: 0 });
	for (const bad of ['', '12.50 food', 'limit food', 'limit food -5', 'limit food 1.234', 'limit food 200 more', 'share project 101', 'share project 12.5']) expect(parse(bad), bad).toBeNull();
});

test('a shop is known again under another number', () => {
	expect(shop('METRO  #1234 MONTREAL')).toBe(shop('Metro #987 Montreal'));
	expect(shop('AMZN Mktp CA*2K4LM')).toBe('amzn mktp ca');
	expect(shop('Spotify P2F88A1')).toBe('spotify');
	expect(shop('7-ELEVEN')).toBe('7-eleven');
	expect(shop('123456')).toBe('123456');
});

test('a statement is read whole or not at all', () => {
	const ok = file('Emergency fund', '2026-11', ['02|SPEND|A ""B"", C|-12.5|87.50', '03|INT|Interest|0.10|87.6']);
	expect(statement(ok.name.replace('.csv', ' (1).csv'), ok.text)).toEqual({
		account: 'EMERGENCYFUND1CAD', name: 'emergency-fund', month: '2026-11', balance: 8760,
		rows: [{ day: '2026-11-02', text: 'A "B", C', cents: -1250 }, { day: '2026-11-03', text: 'Interest', cents: 10 }]
	});
	const fails = (f: { name: string; text: string }) => expect(() => statement(f.name, f.text));
	fails({ ...ok, name: 'activities.csv' }).toThrow('not a Wealthsimple');
	fails({ ...ok, text: ok.text.replace('amount', 'net') }).toThrow('not a Wealthsimple');
	fails({ ...ok, text: ok.text.replace('0.10', '0.20') }).toThrow('the balance is off at line 3');
	fails({ ...ok, text: ok.text.replace('0.10', 'x') }).toThrow('cannot read line 3');
	fails({ ...ok, text: ok.text.replace('2026-11-03', '2026-12-03') }).toThrow('cannot read line 3');
	fails({ ...ok, text: ok.text.replace(/CAD"$/, 'USD"') }).toThrow('not in CAD');
});

test('the split', () => {
	const shares = (fund: number) => [{ name: 'emergency', pct: 30, goal: 500000, balance: fund }, { name: 'project', pct: 40, goal: null, balance: 0 }, { name: 'investments', pct: 30, goal: null, balance: 0 }];
	const of = (...a: Parameters<typeof split>) => { const p = split(...a); return [p.spending, ...p.parts.map((s) => s.cents), p.stays]; };
	expect(of(200000, 90000, 14000, shares(0))).toEqual([76000, 37200, 49600, 37200, 0]);
	/* A full fund passes its share on, and one that misses $100 takes just that. A cent lost to rounding stays in main. */
	expect(of(200000, 90000, 14000, shares(600000))).toEqual([76000, 0, 70857, 53142, 1]);
	expect(of(200000, 90000, 14000, shares(490000))).toEqual([76000, 10000, 65142, 48857, 1]);
	/* All full, no share, a low month, and more left over than the limits. */
	expect(of(200000, 0, 0, shares(600000).slice(0, 1))).toEqual([0, 0, 200000]);
	expect(of(200000, 90000, 0, [])).toEqual([90000, 110000]);
	expect(of(50000, 90000, 0, shares(0))).toEqual([90000, 0, 0, 0, -40000]);
	expect(of(1000, 100, 500, [])).toEqual([0, 1000]);
});

test('a month from its files to the transfers', async () => {
	const type = (text: string) => budgetAction({ text });
	const sort = (shop: string, kind: string) => budgetAction({ shop, kind });
	for (const line of ['limit food 300', 'limit gas 100', 'share emergency 50', 'goal emergency 1000', 'share project 50']) await type(line);
	const main = file('Main', '2026-11', ['01|AFT_IN|Pay|2000|2000', '02|TRFOUT|To spending|-400|1600']);
	const spending = file('Spending', '2026-11', ['02|TRFIN|From main|400|400', '05|SPEND|METRO #1234|-50|350', '09|SPEND|METRO #9876|-60|290', '10|SPEND|METRO #1234|10|300']);
	const fund = file('Emergency', '2026-11', ['02|TRFIN|From main|900|900']);
	let b = await budgetAction({ files: [main, spending, fund] });
	expect(b.plan).toBeNull();
	/* The fund's rows are not asked: only its balance counts. */
	expect(b.shops.map((s) => [s.name, s.kind, s.cents])).toEqual([['pay', null, 200000], ['to spending', null, -40000], ['from main', null, 40000], ['metro', null, -10000]]);
	for (const [shop, kind] of [['pay', 'income'], ['to spending', 'move'], ['from main', 'move'], ['metro', 'food']]) b = await sort(shop, kind);
	expect(b.limits[0]).toEqual({ name: 'food', amount: 30000, done: 10000, usual: null });
	expect(b.months).toEqual([{ month: '2026-11', in: 200000, out: 10000 }]);
	expect(b.missing).toEqual([]);
	expect([b.plan!.left, b.plan!.spending, b.plan!.parts.map((p) => p.cents), b.plan!.stays]).toEqual([30000, 10000, [10000, 180000], 0]);

	/* The same files again change nothing, a bad one in the lot keeps all of them out, and December knows the shops. */
	expect(await budgetAction({ files: [main, spending, fund] })).toEqual(b);
	const december = file('Spending', '2026-12', ['01|SPEND|METRO #5|-20|280']);
	await expect(budgetAction({ files: [december, { name: 'x.csv', text: '' }] })).rejects.toThrow('x.csv: not a Wealthsimple');
	expect((await type('limit gas 0')).month).toBe('2026-11');
	b = await budgetAction({ files: [december, file('Main', '2026-12', [])] });
	expect([b.month, b.limits[0].done, b.shops[0].kind, b.missing, b.plan!.left]).toEqual(['2026-12', 2000, 'food', ['emergency'], 28000]);

	/* Three sorted months give what a limit usually takes. */
	const october = (shop: string) => budgetAction({ files: [file('Spending', '2026-10', [`04|SPEND|${shop}|-30|0`])] });
	expect((await october('METRO #7')).limits[0].usual).toBe(5000);
	expect((await october('NEW SHOP')).limits[0].usual).toBeNull();

	await expect(type('share investments 1')).rejects.toThrow('only 0% is free');
	await expect(type('goal investments 5')).rejects.toThrow('no share for investments');
	await expect(type('share main 5')).rejects.toThrow('main keeps');
	await expect(type('limit income 5')).rejects.toThrow('taken');
	await expect(type('12.50 food lunch')).rejects.toThrow('try limit food 300');
	/* Without its limit a shop has to be sorted again. */
	expect((await type('limit food 0')).shops[0].kind).toBeNull();
});
