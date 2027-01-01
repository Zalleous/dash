import { beforeEach, expect, test, vi } from 'vitest';
import { budgetAction } from '#lib/panels/budget/data.server.ts';
import { activities, parse, shop } from '#lib/panels/budget/parse.ts';
import { index, saved, split } from '#lib/panels/budget/plan.ts';
import { db } from '#lib/server/db.ts';

beforeEach(() => db.exec('DELETE FROM limits; DELETE FROM bills; DELETE FROM shares; DELETE FROM shops; DELETE FROM balances; DELETE FROM transactions'));

/* Rows as day|account|payee|amount, and a status when it is not Completed. */
const csv = (...rows: string[]) => ['transaction_date,transaction_time,account_number,account_name,account_type,transaction_type,transaction_sub_type,status,payee,payee_email,amount,currency,notes,tags', ...rows.map((r) => {
	const [day, account, payee, amount, status = 'Completed'] = r.split('|');
	return `${day},10:00:00,123,${account},Chequing,Interest,,${status},${payee},,${amount},CAD,,`;
})].join('\n');
const upload = (...rows: string[]) => budgetAction({ csv: csv(...rows) });
const type = (text: string) => budgetAction({ text });
const sort = (shop: string, kind: string) => budgetAction({ shop, kind });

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

test('an export is read whole or not at all', () => {
	const ok = csv('2026-11-02|Emergency  fund|"A ""B"", C"|-12.5', '2026-11-03|Main||0.10', '2026-11-04|Main|Shop|-5|Pending').replace(',,\n', ',"two\nlines",\n');
	expect(activities(`\uFEFF${ok}\r\n`)).toEqual({
		rows: [{ account: 'emergency-fund', day: '2026-11-02', text: 'A "B", C', cents: -1250 }, { account: 'main', day: '2026-11-03', text: 'Interest', cents: 10 }],
		left: 1
	});
	const fails = (text: string) => expect(() => activities(text));
	fails('').toThrow('not a Wealthsimple');
	fails(ok.replace('amount', 'net')).toThrow('not a Wealthsimple');
	fails('effective_date,account_name,net_cash_amount').toThrow('pick only the chequing accounts');
	fails(ok.replace('0.10', 'x')).toThrow('cannot read line 3');
	fails(ok.replace('0.10', '0.10,')).toThrow('cannot read line 3');
	fails(ok.replace('2026-11-03', '3/11/2026')).toThrow('cannot read line 3');
	fails(ok.replace('0.10,CAD', '0.10,USD')).toThrow('line 3 is not in CAD');
	fails(csv(...Array(1000).fill('2026-11-03|Main|Shop|-1'))).toThrow('stops at 1000');
});

test('the split', () => {
	const shares = (fund: number) => [{ name: 'emergency', pct: 30, goal: 500000, balance: fund }, { name: 'project', pct: 40, goal: null, balance: 0 }, { name: 'investments', pct: 30, goal: null, balance: 0 }];
	const of = (...a: Parameters<typeof split>) => { const p = split(...a); return [p.spending, ...p.parts.map((s) => s.cents), p.stays]; };
	expect(of(200000, 90000, 14000, shares(0))).toEqual([76000, 37200, 49600, 37200, 0]);
	/* A full fund passes its share on, and one that misses $100 takes just that. A cent lost to rounding stays in main. */
	expect(of(200000, 90000, 14000, shares(600000))).toEqual([76000, 0, 70857, 53142, 1]);
	expect(of(200000, 90000, 14000, shares(490000))).toEqual([76000, 10000, 65142, 48857, 1]);
	/* All full, no share, and more left over than the limits. */
	expect(of(200000, 0, 0, shares(600000).slice(0, 1))).toEqual([0, 0, 200000]);
	expect(of(200000, 90000, 0, [])).toEqual([90000, 110000]);
	expect(of(1000, 100, 500, [])).toEqual([0, 1000]);
	/* A pay that does not fill spending all goes there, and an empty main moves nothing. */
	expect(of(50000, 90000, 0, shares(0))).toEqual([50000, 0, 0, 0, 0]);
	expect(split(50000, 90000, 0, shares(0)).short).toBe(40000);
	expect(of(0, 90000, 0, shares(0))).toEqual([0, 0, 0, 0, 0]);
	expect(of(-500, 90000, 0, [])).toEqual([0, -500]);
});

test('a month from its files to the transfers', async () => {
	for (const line of ['limit food 300', 'limit gas 100', 'share emergency 50', 'goal emergency 1000', 'share project 50']) await type(line);
	await expect(type('value investments 5')).rejects.toThrow('upload an export first');
	const november = ['2026-11-01|Main|Pay|2000', '2026-11-02|Main|To spending|-400', '2026-11-02|Spending|From main|400', '2026-11-05|Spending|METRO #1234|-50', '2026-11-09|Spending|METRO #9876|-60', '2026-11-10|Spending|METRO #1234|10', '2026-11-02|Emergency|From main|900'];
	let b = await upload(...november);
	/* The fund's rows are not asked: only its balance counts. */
	expect(b.shops.map((s) => [s.name, s.kind, s.cents])).toEqual([['pay', null, 200000], ['to spending', null, -40000], ['from main', null, 40000], ['metro', null, -10000]]);
	for (const [shop, kind] of [['pay', 'income'], ['to spending', 'move'], ['from main', 'move'], ['metro', 'food']]) b = await sort(shop, kind);
	expect(b.limits[0]).toEqual({ name: 'food', amount: 30000, done: 10000, usual: null });
	expect(b.months).toEqual([{ month: '2026-11', in: 200000, out: 10000 }]);
	expect(b.missing).toEqual([]);
	expect([b.plan!.left, b.plan!.spending, b.plan!.parts.map((p) => p.cents), b.plan!.stays]).toEqual([30000, 10000, [10000, 140000], 0]);

	expect(b.accounts.map((a) => [a.name, a.balance, a.rows.length])).toEqual([['main', 160000, 2], ['spending', 30000, 4], ['emergency', 90000, 1]]);
	expect(b.accounts[2]).toEqual({ name: 'emergency', month: '2026-11', balance: 90000, typed: false, short: false, past: [], rows: [{ day: '2026-11-02', text: 'From main', cents: 90000 }] });

	/* The same export again changes nothing, a refused one neither, and December knows the shops. */
	expect(await upload(...november)).toEqual(b);
	await expect(upload('2026-12-01|Spending|METRO #5|-20')).rejects.toThrow('this has 2026-12-01 to 2026-12-01 and dash has 2026-11-01 to 2026-11-10');
	await expect(upload('2026-12-01|Spending|METRO #5|-20|Pending')).rejects.toThrow('no completed row');
	expect((await type('limit gas 0')).month).toBe('2026-11');
	const december = ['2026-12-01|Spending|METRO #5|-20', '2026-12-31|Main||0'];
	b = await upload(...november, ...december, '2026-12-31|Spending|METRO #5|-9|Pending');
	expect([b.month, b.limits[0].done, b.shops.find((s) => s.name === 'metro')!.kind, b.missing, b.plan!.left, b.left]).toEqual(['2026-12', 2000, 'food', [], 28000, 1]);
	/* What moved nothing still holds what it held. */
	expect(b.accounts[2]).toMatchObject({ month: '2026-12', balance: 90000, past: [{ month: '2026-11', balance: 90000 }], rows: [] });

	/* Only the days of the export are replaced: here from November 10 to December 31, with a purchase that came in late. */
	b = await upload(november[5], ...december, '2026-12-30|Spending|METRO #6|-30');
	expect([b.limits[0].done, b.plan!.left, b.accounts[0].balance]).toEqual([5000, 25000, 160000]);

	/* The three months before the one that runs give what a limit usually takes: $100, $50 and nothing. */
	const months = [...november, ...december, '2026-12-30|Spending|METRO #6|-30', '2027-01-31|Main||0', '2027-02-04|Spending|METRO #5|-90'];
	await sort('interest', 'income');
	expect((await upload(...months)).limits[0]).toMatchObject({ done: 9000, usual: 5000 });
	/* No rows for two months: it may have been left out of the export. */
	expect((await upload(...months)).missing).toEqual(['emergency']);
	expect((await upload(...months, '2027-01-09|Spending|NEW SHOP|-1')).limits[0].usual).toBeNull();

	await expect(type('share investments 1')).rejects.toThrow('only 0% is free');
	await expect(type('goal investments 5')).rejects.toThrow('no share for investments');
	await expect(type('share main 5')).rejects.toThrow('main keeps');
	await expect(type('limit income 5')).rejects.toThrow('taken');
	await expect(type('12.50 food lunch')).rejects.toThrow('try limit food 300');
	/* Without its limit a shop has to be sorted again. */
	await upload(...november, ...december, '2027-01-02|Spending|METRO #5|-1');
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

test('each pay is split once', async () => {
	for (const line of ['limit food 300', 'share project 75', 'share fun 25']) await type(line);
	const of = (b: Awaited<ReturnType<typeof type>>) => [b.plan!.spending, b.plan!.short, ...b.plan!.parts.map((p) => p.cents), b.plan!.stays];
	const moved = (day: string, ...to: [string, number][]) => to.flatMap(([name, n]) => [`${day}|Main|To ${name}|-${n}`, `${day}|${name}|From main|${n}`]);
	/* The first pay does not fill spending, and the next one does what it missed. */
	const rows = ['2027-01-07|Main|Pay|200'];
	expect(of(await upload(...rows))).toEqual([20000, 10000, 0, 0, 0]);
	rows.push(...moved('2027-01-07', ['Spending', 200]));
	expect(of(await upload(...rows))).toEqual([0, 10000, 0, 0, 0]);
	rows.push('2027-01-14|Main|Pay|500');
	expect(of(await upload(...rows))).toEqual([10000, 0, 30000, 10000, 0]);
	/* Moved, there is nothing left to move, on the same day or later in the week. */
	rows.push(...moved('2027-01-14', ['Spending', 100], ['Project', 300], ['Fun', 100]));
	expect(of(await upload(...rows))).toEqual([0, 0, 0, 0, 0]);
	rows.push('2027-01-18|Spending|METRO #1|-60');
	expect(of(await upload(...rows))).toEqual([0, 6000, 0, 0, 0]);
	/* A skipped week waits in main, over the end of a month too. */
	rows.push('2027-01-28|Main|Pay|500', '2027-02-04|Main|Pay|500');
	expect(of(await upload(...rows))).toEqual([6000, 0, 70500, 23500, 0]);
});

test('a yearly bill kept in spending', async () => {
	/* A bill is saved for from the month it is typed in. */
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 3) });
	const of = (b: Awaited<ReturnType<typeof type>>) => [b.bills[0].saved, b.bills[0].add, b.plan && [b.plan.left, b.plan.spending]];
	const until = ['2026-12-01|Main|Pay|9000', '2026-12-01|Spending|From main|280'];
	await type('limit food 500');
	await sort('metro', 'food');
	await sort('from main', 'move');
	await upload(...until);
	expect(of(await type('bill insurance 600 december'))).toEqual([0, 5000, [28000, 22000]]);
	vi.useRealTimers();
	/* Three months in, filled up to $500 and $150: what was spent is put back, over the limits or not. */
	until.push('2027-03-01|Spending|From main|370');
	expect(of(await upload(...until))).toEqual([15000, 5000, [65000, 0]]);
	expect(of(await upload(...until, '2027-03-05|Spending|METRO #1|-530'))).toEqual([15000, 5000, [12000, 53000]]);
	until.push('2027-03-05|Spending|METRO #1|-500');
	expect(of(await upload(...until))).toEqual([15000, 5000, [15000, 50000]]);
	/* A new month adds its part. */
	expect(of(await upload(...until, '2027-04-01|Spending|From main|500'))).toEqual([20000, 5000, [65000, 5000]]);
	/* Due: it waits for what is not sorted, stays until it is paid, then starts over. */
	until.push('2027-12-01|Spending|From main|950', '2027-12-05|Spending|METRO #1|-500');
	expect(of(await upload(...until))).toEqual([60000, 0, [60000, 50000]]);
	expect(of(await upload(...until, '2027-12-06|Spending|INSURER|-600'))).toEqual([60000, 0, null]);
	const b = await sort('insurer', 'insurance');
	expect(of(b)).toEqual([0, 5000, [0, 50000]]);
	expect(b.months[0].out).toBe(110000);

	await expect(type('limit insurance 5')).rejects.toThrow('taken');
	await expect(type('bill food 5 may')).rejects.toThrow('taken');
	expect((await type('bill insurance 0')).bills).toEqual([]);
});

test('a typed value for an account that is not in the export', async () => {
	const of = (b: Awaited<ReturnType<typeof type>>, name: string) => b.accounts.filter((a) => a.name === name).map((a) => [a.typed, a.month, a.balance, a.past.map((p) => p.balance)]);
	const project = (b: Awaited<ReturnType<typeof type>>) => b.plan!.parts.find((p) => p.name === 'project')!.balance;
	await type('share project 50');
	await sort('from main', 'move');
	await upload('2027-12-01|Spending|From main|100');
	expect(of(await type('value investments 1250'), 'investments')).toEqual([[true, '2027-12', 125000, []]]);
	expect(project(await type('value project 100'))).toBe(10000);
	/* Rows from a later month add to it. */
	expect(project(await upload('2027-12-01|Spending|From main|100', '2028-01-05|Project|From main|250'))).toBe(35000);
	expect(of(await type('value investments 1300'), 'investments')).toEqual([[true, '2028-01', 130000, [125000]]]);
	expect(of(await type('value investments 0'), 'investments')).toEqual([]);
});

test('money from before the first row', async () => {
	const spending = (b: Awaited<ReturnType<typeof type>>) => { const a = b.accounts.find((a) => a.name === 'spending')!; return [a.short, a.balance, a.past.map((p) => p.balance), !!b.plan]; };
	const december = '2027-12-03|Spending|METRO|-40';
	/* Below $0 the transfers wait for what the account holds now. */
	expect(spending(await upload(december))).toEqual([true, -4000, [], false]);
	expect(spending(await type('value spending 60'))).toEqual([false, 6000, [], true]);
	/* A row that comes in late, the next month and an older one each count once. */
	expect(spending(await upload(december, '2027-12-04|Spending|METRO|-10'))).toEqual([false, 5000, [], true]);
	expect(spending(await upload(december, '2028-01-02|Spending|METRO|-20'))).toEqual([false, 4000, [6000], true]);
	expect(spending(await upload('2027-11-30|Spending|METRO|-5', december))).toEqual([false, 4000, [6000, 10000], true]);
	/* A later one corrects it from its month on, and an account can hold nothing. */
	expect(spending(await type('value spending 0'))).toEqual([false, 0, [6000, 10000], true]);
});

test('a goal in months of spending', async () => {
	const of = (b: Awaited<ReturnType<typeof type>>) => [b.need, b.shares.find((s) => s.name === 'emergency')!.goal];
	await type('share emergency 50');
	await type('limit food 500');
	expect(of(await type('goal emergency 6x'))).toEqual([50000, 300000]);
	expect(of(await type('bill plate 240 may'))).toEqual([52000, 312000]);
	expect(of(await type('limit food 100'))).toEqual([12000, 72000]);
	await type('bill plate 0');
	/* Nothing to count months of: no goal, instead of one that is already reached. */
	expect(of(await type('limit food 0'))).toEqual([0, null]);
	expect(of(await type('goal emergency 5000'))).toEqual([0, 500000]);
});
