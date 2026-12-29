import { expect, test } from 'vitest';
import { budgetAction } from '#lib/panels/budget/data.server.ts';
import { parse, shop, statement } from '#lib/panels/budget/parse.ts';
import { index, saved, split } from '#lib/panels/budget/plan.ts';

const file = (account: string, month: string, rows: string[]) => ({
	name: `${account}-monthly-statement-transactions-${account.replace(/\W/g, '')}1CAD-${month}-01.csv`,
	text: ['"date","transaction","description","amount","balance","currency"', ...rows.map((r) => `"${month}-${r.split('|').join('","')}","CAD"`)].join('\n')
});

test('a typed line', () => {
	expect(parse('Limit Food 12,5')).toEqual({ op: 'limit', name: 'food', amount: 1250 });
	expect(parse('share project 40%')).toEqual({ op: 'share', name: 'project', amount: 40 });
	expect(parse('goal emergency 0')).toEqual({ op: 'goal', name: 'emergency', amount: 0 });
	expect(parse('goal emergency 6X')).toEqual({ op: 'goal', name: 'emergency', amount: -6 });
	expect(parse('bill insurance 600 june')).toEqual({ op: 'bill', name: 'insurance', amount: 60000, due: 5 });
	expect(parse('bill insurance 600 Sept')).toMatchObject({ due: 8 });
	expect(parse('value investments 1250.5')).toEqual({ op: 'value', name: 'investments', amount: 125050 });
	expect(parse('bill insurance 0')).toMatchObject({ op: 'bill', amount: 0 });
	for (const bad of ['', 'bill insurance 600', 'bill insurance 600 ju', 'bill insurance 600 juin', 'bill insurance 0 x', 'limit food 200 june', '12.50 food', 'limit food', 'limit food -5', 'limit food 1.234', 'limit food 200 more', 'goal emergency 0x', 'goal emergency -6', 'limit food 6x', 'share project 101', 'share project 12.5']) expect(parse(bad), bad).toBeNull();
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
	await expect(type('value investments 5')).rejects.toThrow('upload a statement first');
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

	expect(b.accounts.map((a) => [a.name, a.balance, a.rows.length])).toEqual([['main', 160000, 2], ['spending', 30000, 4], ['emergency', 90000, 1]]);
	expect(b.accounts[2]).toEqual({ name: 'emergency', month: '2026-11', balance: 90000, typed: false, past: [], rows: [{ day: '2026-11-02', text: 'From main', cents: 90000 }] });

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

test('a yearly bill is saved for in equal parts', () => {
	const at = (month: string, since: string, paid: string | null = null) => saved({ amount: 60000, due: 5, since: index(since), paid: paid ? index(paid) : null }, index(month));
	const year = (n: number, since: string, paid: string | null = null) => Array.from({ length: n }, (_, i) => at(`2027-${String(i + 1).padStart(2, '0')}`, since, paid));
	/* From January all of it is there in June, and stays until it is paid. */
	expect(year(8, '2027-01')).toEqual([10000, 20000, 30000, 40000, 50000, 60000, 60000, 60000]);
	expect(at('2026-12', '2027-01')).toBe(0);
	expect(at('2027-06', '2027-06')).toBe(60000);
	/* Paid on time, early or late, the next one is due in June 2028. */
	expect([at('2027-06', '2027-01', '2027-06'), at('2027-07', '2027-01', '2027-06'), at('2028-05', '2027-01', '2027-06'), at('2028-06', '2027-01', '2027-06')]).toEqual([0, 5000, 55000, 60000]);
	expect([at('2027-05', '2027-01', '2027-05'), at('2027-06', '2027-01', '2027-05'), at('2028-06', '2027-01', '2027-05')]).toEqual([0, 4615, 60000]);
	expect([at('2027-08', '2027-01', '2027-08'), at('2028-06', '2027-01', '2027-08')]).toEqual([0, 60000]);
	/* A payment from before the bill was typed. */
	expect(at('2027-01', '2027-01', '2026-06')).toBe(10000);
	expect(at('2027-01', '2027-01', '2024-06')).toBe(10000);
});

/* Goes on from the month above: the last statement is December 2026. */
test('a yearly bill kept in spending', async () => {
	const type = (text: string) => budgetAction({ text });
	const spending = (month: string, ...rows: string[]) => budgetAction({ files: [file('Spending', month, rows)] });
	const of = (b: Awaited<ReturnType<typeof type>>) => [b.bills[0].saved, b.bills[0].add, b.plan && [b.plan.left, b.plan.spending]];
	await type('limit food 500');
	expect(of(await type('bill insurance 600 december'))).toEqual([0, 5000, [28000, 27000]]);
	/* Three months in: $30 over the limits is put back, $40 under them is taken off, just the parts change nothing. */
	expect(of(await spending('2027-03', '05|SPEND|METRO #1|-530|120'))).toEqual([15000, 5000, [-3000, 58000]]);
	expect(of(await spending('2027-03', '05|SPEND|METRO #1|-460|190'))).toEqual([15000, 5000, [4000, 51000]]);
	expect(of(await spending('2027-03', '05|SPEND|METRO #1|-500|150'))).toEqual([15000, 5000, [0, 55000]]);
	/* Due: it waits for what is not sorted, stays until it is paid, then starts over. */
	expect(of(await spending('2027-12', '05|SPEND|METRO #1|-500|600'))).toEqual([60000, 0, [0, 50000]]);
	expect(of(await spending('2027-12', '05|SPEND|METRO #1|-500|600', '06|SPEND|INSURER|-600|0'))).toEqual([60000, 0, null]);
	const b = await budgetAction({ shop: 'insurer', kind: 'insurance' });
	expect(of(b)).toEqual([0, 5000, [0, 55000]]);
	expect(b.months[0].out).toBe(110000);

	await expect(type('limit insurance 5')).rejects.toThrow('taken');
	await expect(type('bill food 5 may')).rejects.toThrow('taken');
	expect((await type('bill insurance 0')).bills).toEqual([]);
});

/* Goes on from the bill: the last statement is December 2027. */
test('a typed value for an account without statements', async () => {
	const type = (text: string) => budgetAction({ text });
	const of = (b: Awaited<ReturnType<typeof type>>, name: string) => b.accounts.filter((a) => a.name === name).map((a) => [a.typed, a.month, a.balance, a.past.map((p) => p.balance)]);
	const project = (b: Awaited<ReturnType<typeof type>>) => b.plan!.parts.find((p) => p.name === 'project')!.balance;
	let b = await type('value investments 1250');
	expect(of(b, 'investments')).toEqual([[true, '2027-12', 125000, []]]);
	expect(project(await type('value project 100'))).toBe(10000);
	const months = b.months.length;
	/* A newer statement wins over a typed value. */
	await budgetAction({ files: [file('Spending', '2028-01', ['05|SPEND|METRO #1|-10|90']), file('Project', '2028-01', ['05|TRFIN|From main|250|250'])] });
	b = await type('value investments 1300');
	expect(of(b, 'investments')).toEqual([[true, '2028-01', 130000, [125000]]]);
	expect([project(b), b.months.length]).toEqual([25000, months + 1]);
	await expect(type('value spending 5')).rejects.toThrow('read from its statement');
	expect(of(await type('value investments 0'), 'investments')).toEqual([]);
});

/* Goes on from the values: food is the only limit, at $500. */
test('a goal in months of spending', async () => {
	const type = (text: string) => budgetAction({ text });
	const of = (b: Awaited<ReturnType<typeof type>>) => [b.need, b.shares.find((s) => s.name === 'emergency')!.goal];
	expect(of(await type('goal emergency 6x'))).toEqual([50000, 300000]);
	expect(of(await type('bill plate 240 may'))).toEqual([52000, 312000]);
	expect(of(await type('limit food 100'))).toEqual([12000, 72000]);
	await type('bill plate 0');
	/* Nothing to count months of: no goal, instead of one that is already reached. */
	expect(of(await type('limit food 0'))).toEqual([0, null]);
	expect(of(await type('goal emergency 5000'))).toEqual([0, 500000]);
});
