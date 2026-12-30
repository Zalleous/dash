/* The `## Costs` section of a project note: one item per line under `### Stage` headings, with the price of one,
   `- [ ] 3x [Name](link) · $12.50`. The box is empty to buy, / ordered, x received. */
export type Item = { raw: string; stage: string; state: ' ' | '/' | 'x'; name: string; href: string | null; count: number; cents: number | null };

const NEXT = { ' ': '/', '/': 'x', x: ' ' } as const;

/* A price that is not clearly one ($12,50 or $1.234) gives null, which the panel shows as ?, never a wrong amount. */
const PRICE = /\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d,.]*\d)/;

function parseItem(raw: string, stage: string): Item | null {
	const m = raw.match(/^- \[([ /x])\] (?:(\d+)x )?(.+)$/);
	if (!m) return null;
	const link = m[3].match(/\[(.+?)\]\((https?:\/\/[^\s)]+)\)/);
	const price = (link ? m[3].slice(link.index! + link[0].length) : m[3]).match(PRICE);
	return {
		raw,
		stage,
		state: m[1] as Item['state'],
		name: link?.[1] ?? m[3].slice(0, price?.index).replace(/[\s·]+$/, ''),
		href: link?.[2] ?? null,
		count: Number(m[2] ?? 1),
		cents: price && Math.round(Number(price[1].replaceAll(',', '')) * 100)
	};
}

function* walk(lines: string[]) {
	let on = false;
	let stage = '';
	for (const [line, raw] of lines.entries()) {
		if (/^##? /.test(raw)) [on, stage] = [/^## Costs\b/.test(raw), ''];
		else if (raw.startsWith('### ')) stage = raw.slice(4).trim();
		const item = on && parseItem(raw, stage);
		if (item) yield { line, item };
	}
}

export const parseCosts = (md: string): Item[] => [...walk(md.split('\n'))].map(({ item }) => item);

/* Moves an item to its next state: to buy, ordered, received, then to buy again. */
export function step(md: string, stage: string, raw: string): string {
	const lines = md.split('\n');
	const hit = [...walk(lines)].find(({ item }) => item.raw === raw && item.stage === stage);
	if (!hit) throw new Error('item not found, the note has changed');
	lines[hit.line] = `- [${NEXT[hit.item.state]}]${raw.slice(5)}`;
	return lines.join('\n');
}
