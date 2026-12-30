import { expect, test } from 'vitest';
import { parseCosts, step } from '#lib/panels/costs/costs.ts';

const note = `# Shelf

- [ ] not a cost · $5

## Costs

Prices in CAD.

- [ ] Drill bit $4

### Frame
- [x] 3x [Board ($2 off)](https://example.com/a?b=1) · $1,031.26
- [/] Screws, M6 · $11.9
- [ ] [Glue](https://example.com/g)

### Paint
- [ ] Tin · $12,50
- [/] Screws, M6 · $11.9

## Next

- [ ] not a cost either · $5
`;

test('parse', () => {
	expect(parseCosts(note).map((i) => [i.stage, i.state, i.count, i.name, i.href, i.cents])).toEqual([
		['', ' ', 1, 'Drill bit', null, 400],
		['Frame', 'x', 3, 'Board ($2 off)', 'https://example.com/a?b=1', 103126],
		['Frame', '/', 1, 'Screws, M6', null, 1190],
		['Frame', ' ', 1, 'Glue', 'https://example.com/g', null],
		['Paint', ' ', 1, 'Tin · $12,50', null, null],
		['Paint', '/', 1, 'Screws, M6', null, 1190]
	]);
	expect(parseCosts('# No costs\n')).toEqual([]);
});

test('step changes one line, in its own stage, and comes back around', () => {
	const screws = '- [/] Screws, M6 · $11.9';
	const received = step(note, 'Paint', screws);
	expect(received).toBe(note.replace(`$12,50\n${screws}`, `$12,50\n${screws.replace('/', 'x')}`));
	expect(step(step(received, 'Paint', screws.replace('/', 'x')), 'Paint', screws.replace('/', ' '))).toBe(note);
	expect(() => step(note, '', '- [ ] not a cost · $5')).toThrow('not found');
	expect(() => step(note, 'Paint', '- [ ] Screws, M6 · $11.9')).toThrow('not found');
});
