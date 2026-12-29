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

const HEADER = 'date,transaction,description,amount,balance,currency';
const fields = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => m[1]?.replaceAll('""', '"') ?? m[2]);

/* Wealthsimple's monthly statement as CSV. The account's name, its id and the month are only in the file's name. Throws
   on anything unexpected, also when the balances do not add up: a skipped row would make the transfers wrong. */
export function statement(file: string, text: string) {
	const bad = (why: string) => new Error(`${file}: ${why}`);
	const [, name, account, month] = file.match(/^(.+)-monthly-statement-transactions-([a-z0-9]+)-(\d{4}-\d\d)-\d\d\b.*\.csv$/i) ?? [];
	const [head, ...lines] = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
	if (!name || fields(head).join() !== HEADER) throw bad('not a Wealthsimple monthly statement (keep the file name it came with)');
	let balance: number | null = null;
	const rows = lines.map((line, i) => {
		const [day, , description, amount, after, currency, ...rest] = fields(line);
		const n = cents(amount ?? '');
		const b = cents(after ?? '');
		if (n === null || b === null || rest.length || !/^\d{4}-\d\d-\d\d$/.test(day) || !day.startsWith(month)) throw bad(`cannot read line ${i + 2}`);
		if (currency !== 'CAD') throw bad(`line ${i + 2} is not in CAD`);
		if (balance !== null && balance + n !== b) throw bad(`the balance is off at line ${i + 2}`);
		balance = b;
		return { day, text: description, cents: n };
	});
	return { account: account.toUpperCase(), name: name.trim().toLowerCase().replace(/[\s_]+/g, '-'), month, rows, balance: balance as number | null };
}
