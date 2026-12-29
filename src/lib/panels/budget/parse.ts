/* An amount as whole cents: 12, 12.5, 12,50, $12.50 or -5. Null for anything else. */
function cents(s: string) {
	const m = s.match(/^(-?)\$?(\d{1,7})(?:[.,](\d{1,2}))?\$?$/);
	return m && (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0')));
}

const MONTHS = 'january february march april may june july august september october november december'.split(' ');

/* A typed line: `limit food 300` (cents), `bill insurance 600 june` (cents, and the month from 0), `share project 40`
   (percent), `goal emergency 5000` or `value investments 1250` (cents), 0 to remove it. A goal in months of
   spending, `goal emergency 6x`, is an amount below 0: -6. Null for anything else. */
export function parse(text: string) {
	const [op, name, value, month = '', more] = text.trim().toLowerCase().split(/\s+/);
	if (!value || more || name.length > 30 || (op !== 'limit' && op !== 'bill' && op !== 'share' && op !== 'goal' && op !== 'value')) return null;
	if (op === 'goal' && /^[1-9]\d?x$/.test(value)) return month ? null : { op, name, amount: -parseInt(value) };
	const amount = op === 'share' ? Number(value.match(/^(\d{1,3})%?$/)?.[1] ?? -1) : (cents(value) ?? -1);
	if (amount < 0 || (op === 'share' && amount > 100)) return null;
	if (op !== 'bill') return month ? null : { op, name, amount };
	const due = month.length < 3 ? -1 : MONTHS.findIndex((m) => m.startsWith(month));
	return due < 0 && (month || amount) ? null : { op, name, amount, due };
}

/* What a description is remembered by: without the numbers that change from one purchase to the next.
   shortcut: a shop whose codes hold fewer than 3 digits is asked again each time, add its pattern here then. */
export const shop = (text: string) => {
	const all = text.toLowerCase().replace(/\s+/g, ' ').trim();
	return all.replace(/\*\S*\d\S*|#\d+|[^\s\d]*(?:\d[^\s\d]*){3}\S*/g, '').replace(/\s+/g, ' ').trim() || all;
};

const COLUMNS = ['transaction_date', 'account_name', 'transaction_type', 'transaction_sub_type', 'status', 'payee', 'amount', 'currency'];
const fields = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => m[1]?.replaceAll('""', '"') ?? m[2]);

/* Wealthsimple's activity export of the chequing accounts, for any period. Throws on anything unexpected: a row that is
   missed would make the transfers wrong. `left` counts the rows that are not completed, which are not in `rows`. */
export function activities(csv: string) {
	/* A note can hold a line break, so a line only ends outside quotes. */
	const [head = [], ...lines] = (csv.replace(/^\uFEFF/, '').match(/(?:"[^"]*"|[^"\r\n])+/g) ?? []).map(fields);
	if (head.includes('net_cash_amount')) throw new Error('this is the export of an investment account: pick only the chequing accounts');
	if (COLUMNS.some((c) => !head.includes(c))) throw new Error('not a Wealthsimple activity export');
	if (lines.length >= 1000) throw new Error('Wealthsimple stops at 1000 rows, so some can be missing: export from a later day');
	const rows = lines.flatMap((line, i) => {
		const row = Object.fromEntries(head.map((name, n) => [name, line[n]]));
		if (line.length !== head.length) throw new Error(`cannot read line ${i + 2}`);
		if (row.status !== 'Completed') return [];
		const account = row.account_name.trim().toLowerCase().replace(/[\s_]+/g, '-');
		const n = cents(row.amount);
		if (n === null || !account || !/^\d{4}-\d\d-\d\d$/.test(row.transaction_date)) throw new Error(`cannot read line ${i + 2}`);
		if (row.currency !== 'CAD') throw new Error(`line ${i + 2} is not in CAD`);
		return [{ account, day: row.transaction_date, text: row.payee || `${row.transaction_type} ${row.transaction_sub_type}`.trim(), cents: n }];
	});
	return { rows, left: lines.length - rows.length };
}
