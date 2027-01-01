<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Gauge from '#lib/Gauge.svelte';
	import { commands } from '#lib/commands.svelte.ts';
	import { msg } from '#lib/msg.ts';
	import Panel from '#lib/Panel.svelte';
	import { poll, post, type Data } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import { parse } from '#lib/panels/budget/parse.ts';
	import type { budget } from '#lib/panels/budget/data.server.ts';

	let { id }: { id: string } = $props();
	const data = poll<Data<typeof budget>>('/api/budget', 60_000);
	const b = $derived(data.data);
	const limits = $derived(b?.limits ?? []);
	const bills = $derived(b?.bills ?? []);
	const total = (list: number[]) => list.reduce((n, c) => n + c, 0);
	const left = $derived(total(limits.map((l) => l.amount - l.done)));
	type Budget = NonNullable<typeof b>;
	const goal = (s: Budget['shares'][number]) => (s.goal ? `goal ${usd(s.goal)}${s.times ? ` (${s.times}x)` : ''}` : '');
	const flow = (a: Budget['accounts'][number]) => {
		if (a.month !== b?.month) return `from ${name(a.month)}`;
		const s = b.shares.find((s) => s.name === a.name);
		if (s?.goal) return goal(s);
		if (!a.typed) return `in $${Math.round(sum(a.rows.filter((r) => r.cents > 0)) / 100)}, out $${Math.round(-sum(a.rows.filter((r) => r.cents < 0)) / 100)}`;
		const change = a.balance - (a.past[0]?.balance ?? a.balance);
		return a.past.length ? `${change < 0 ? '' : '+'}${exact(change)} since ${name(a.past[0].month)}` : '';
	};
	/* Why a share gets its amount: the last of its goal, or its part of what Spending leaves. That part is more than the
	   percent that was set once another account has reached its goal. */
	const why = (p: NonNullable<Budget['plan']>['parts'][number], rest: number) =>
		p.goal !== null && p.cents >= p.goal - p.balance ? `to reach ${usd(p.goal)}` : `${rest ? Math.round((100 * p.cents) / rest) : p.pct}% of the rest`;
	const short = $derived(b?.accounts.filter((a) => a.short).map((a) => a.name) ?? []);
	const unsorted = $derived(b?.shops.filter((s) => !s.kind) ?? []);
	const empty = $derived(!!b && !b.month && !limits.length && !bills.length && !b.shares.length);
	const kinds = $derived(['income', 'move', ...limits.map((l) => l.name), ...bills.map((y) => y.name)]);

	/* Whole dollars, cut toward zero so that `left` never promises more than there is; exact() where the cents matter. */
	const usd = (cents: number) => `${cents <= -100 ? '-' : ''}$${Math.abs(Math.trunc(cents / 100))}`;
	/* For the tabs: from $10000, in thousands. */
	const brief = (cents: number) => (Math.abs(cents) < 1_000_000 ? usd(cents) : `${cents < 0 ? '-' : ''}$${Math.trunc(Math.abs(cents) / 100_000)}k`);
	const exact = (cents: number) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
	const sum = (rows: { cents: number }[]) => rows.reduce((n, r) => n + r.cents, 0);
	const moved = $derived(b?.plan ? b.plan.spending + sum(b.plan.parts) : 0);
	const share = (done: number, of: number) => Math.min(100, Math.max(0, (100 * done) / of));

	const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short' });
	/* The name of a YYYY-MM or a YYYY-MM-DD, or of the month n later. */
	const name = (month: string, n = 0) => monthFormat.format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n)).toLowerCase();

	const day = $derived(b?.day ? `${name(b.day)} ${Number(b.day.slice(8))}` : '');

	let text = $state('');
	let error = $state('');
	let note = $state('');
	let typing = $state(false);
	/* The face on show. Until one is picked, shops to sort come first. */
	type Face = 'spend' | 'move' | 'held';
	let tab = $state<Face>();
	const face = $derived(tab ?? (unsorted.length ? 'move' : 'spend'));
	const tabs = $derived<[Face, string, string][]>([
		['spend', 'spend', limits.length ? brief(left) : ''],
		unsorted.length ? ['move', 'sort', `${unsorted.length}`] : ['move', 'move', b?.plan ? brief(moved) : ''],
		['held', 'held', b?.accounts.length ? brief(total(b.accounts.map((a) => a.balance))) : '']
	]);
	/* Whether the face shows its folded rows: the sorted shops, or the months before. */
	let more = $state(false);
	/* The open shop, '' for none. Until one is clicked, the first one to sort. */
	let open = $state<string | null>(null);
	const shop = $derived(open ?? unsorted[0]?.name);
	/* The account that shows its months and rows, by its place in the list. */
	let look = $state(-1);
	let picker = $state<HTMLInputElement>();
	let input = $state<HTMLInputElement>();
	const send = (body: object) => post('budget', body).then(({ left }) => ((note = left ? `${left} not completed yet, left out` : ''), data.reload()));
	const run = (body: object) => send(body).then(() => (error = ''), (e) => (error = msg(e)));
	const type = () => send({ text }).then(() => (text = error = ''), (e) => (error = msg(e)));
	async function upload(files: FileList | null | undefined) {
		note = '';
		if (files && files.length > 1) error = 'one file at a time: pick all your accounts in one export';
		else if (files?.length) {
			await run({ csv: await files[0].text() });
			if (!error) tab = 'move';
		}
		/* So that the same file can be picked again. */
		if (picker) picker.value = '';
	}

	/* Ctrl+K takes the same lines. */
	commands((q) => {
		const line = parse(q);
		return line ? [{ label: `budget: ${q}`, hint: line.op, run: () => send({ text: q }) }] : [];
	});

	/* The empty state's drawing (Empty.svelte). */
	const DRAWING = String.raw`
   ___====___
  /          \__
 |  o         __|
 |           |
  \__________/
   ||      ||
`;
</script>

<Panel {id} {strip} attention={limits.some((l) => l.done > l.amount)} facts={b?.month ? [['in', usd(b.months[0].in)], ['out', usd(b.months[0].out)]] : []}>
	{#if b}
		<!-- svelte-ignore a11y_no_static_element_interactions (the upload button does the same) -->
		<div class="body" ondragover={(e) => e.preventDefault()} ondrop={(e) => (e.preventDefault(), upload(e.dataTransfer?.files))}>
			{#if typing || empty}
				<form onsubmit={(e) => (e.preventDefault(), type())}>
					<input bind:this={input} bind:value={text} placeholder={!limits.length ? 'limit food 300' : !b.shares.length ? 'share project 40' : 'goal emergency 5000'} aria-label="Set a limit, a bill, a share, a goal or a value" title="limit food 300, bill insurance 600 june (once a year), share project 40 (percent), goal emergency 5000 or 6x (months of spending), value investments 1250 (what an account holds now). 0 removes it." maxlength="200" autocomplete="off" autocapitalize="off" enterkeyhint="done" />
				</form>
			{/if}
			{#if error}<div class="err" role="alert">{error}</div>{/if}
			{#if note}<div class="hint" role="status">{note}</div>{/if}

			{#if empty}
				<Empty drawing={DRAWING} text="drop a bank export here, or type limit food 300" />
			{:else if face === 'spend'}
				<!-- In every row the filled part of the gauge is money there is, and the amount beside it is that money. -->
				<div class="rows">
					{#if limits.length}
						<div class="row title">
							<span class="name">left to spend{b.month ? ` in ${name(b.month)}` : ''}</span>
							<span>{usd(left)}</span>
							<span class="muted">of {usd(total(limits.map((l) => l.amount)))}</span>
						</div>
					{:else}<div class="hint">no limits yet: press + and type limit food 300</div>{/if}
					{#each limits as l (l.name)}
						{@const over = l.done - l.amount}
						<div class="row" title="{exact(l.done)} of {exact(l.amount)} spent">
							<span class="name">{#if over > 0}<span class="mark" aria-hidden="true">✱&nbsp;</span>{/if}{l.name}</span>
							<Gauge value={share(-over, l.amount)} />
							{#if over > 0}<span class="err">{exact(over)} over</span>{:else}<span>{usd(-over)}</span><span class="muted">of {usd(l.amount)}</span>{/if}
						</div>
						{#if l.usual !== null && Math.abs(l.usual - l.amount) > l.amount / 4}<div class="hint">usually {usd(l.usual)}, the limit is {usd(l.amount)}</div>{/if}
					{/each}

					{#if bills.length}
						<div class="row title">
							<span class="name">saved for yearly bills</span>
							<span>{usd(total(bills.map((y) => y.saved)))}</span>
							<span class="muted">of {usd(total(bills.map((y) => y.amount)))}</span>
						</div>
					{/if}
					{#each bills as y (y.name)}
						{@const full = y.saved === y.amount}
						<div class="row" title="{exact(y.saved)} of {exact(y.amount)}{b.month && !full ? `, +${exact(y.add)} in ${name(b.month, 1)}` : ''}">
							<span class="name">{y.name} <span class="muted">by {monthFormat.format(new Date(2000, y.due)).toLowerCase()}</span></span>
							<Gauge value={share(y.saved, y.amount)} />
							<span>{usd(y.saved)}</span>
							<span class="muted">of {usd(y.amount)}</span>
						</div>
						{#if full}<div class="hint">{y.name} is due and not paid yet</div>{/if}
					{/each}

					{#if b.need}
						<div class="row cost" title="The limits together, and a twelfth of each yearly bill">
							<span class="name">a month costs{bills.length ? ', with the bills' : ''}</span>
							<span>{usd(b.need)}</span>
						</div>
					{/if}
				</div>
			{:else if face === 'move'}
				{#if unsorted.length}
					<div class="hint">{unsorted.length === 1 ? '1 new shop: what was it for?' : `${unsorted.length} new shops: what was each one for?`}</div>
				{:else if b.plan}
					{@const rest = moved - b.plan.spending + b.plan.stays}
					<div class="rows tree" title="What Main holds, split. Once moved, the next upload takes it into account.">
						<div class="row"><span class="from">main</span><span class="hint">{day}</span><span>{exact(moved + b.plan.stays)}</span></div>
						{@render branch('├', 'spending', `to reach ${usd(b.plan.limits)}`, exact(b.plan.spending))}
						{#each b.plan.parts as p (p.name)}{@render branch('├', p.name, why(p, rest), exact(p.cents))}{/each}
						{@render branch('└', 'main', 'keeps', exact(b.plan.stays))}
					</div>
					{#if b.plan.short}<div class="hint">spending still misses {exact(b.plan.short)}, the next pay adds it</div>{/if}
				{:else if short.length}
					<div class="hint">{short.join(' and ')} held money before this export: type value {short[0]} and its balance in the app</div>
				{:else}
					<div class="hint">upload a bank export to see what to move</div>
					<div class="rows tree">
						{#each b.shares as s, i (s.name)}{@render branch(i < b.shares.length - 1 ? '├' : '└', s.name, goal(s), `${s.pct}%`)}{/each}
					</div>
				{/if}
				{#if b.month && b.missing.length}<div class="hint">no recent rows for {b.missing.join(', ')}: in the export?</div>{/if}

				<ul>
					{#each more ? b.shops : unsorted as s (s.name)}
						<li>
							<button class="shop" aria-expanded={shop === s.name} onclick={() => (open = shop === s.name ? '' : s.name)}>
								<span class="amount">{exact(s.cents)}</span>
								<span class="name">{s.name}</span>
								<span class="muted">{s.kind ?? '?'}</span>
							</button>
							{#if shop === s.name}
								<div class="hint">{s.rows.map((r) => `${r.day.slice(8)}: ${exact(r.cents)}`).join(', ')}</div>
								<div class="kinds">
									{#each kinds as kind (kind)}
										<button class:on={s.kind === kind} aria-pressed={s.kind === kind} title={kind === 'move' ? 'Between your own accounts: neither spent nor earned' : undefined} onclick={() => run({ shop: s.name, kind }).then(() => ((open = null), (tab = 'move')))}>{kind}</button>
									{/each}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
				{#if b.shops.length > unsorted.length}{@render fold(`${b.shops.length - unsorted.length} sorted`)}{/if}
			{:else}
				<div class="rows held">
					<div class="hint">{day ? `balance on ${day}` : 'upload a bank export to see the accounts'}</div>
					{#each b.accounts as a, i (i)}
						<button class="row account" aria-expanded={look === i} onclick={() => (look = look === i ? -1 : i)}>
							<span class="name">{a.name}</span>
							<span class="hint">{flow(a)}</span>
							<span>{exact(a.balance)}</span>
						</button>
						{#if look === i}
							{#each a.rows as r, n (n)}<div class="hint">{r.day.slice(8)}: {exact(r.cents)} {r.text}</div>{/each}
							<div class="hint">{a.past.length ? `before: ${a.past.map((p) => `${name(p.month)} ${exact(p.balance)}`).join(', ')}` : 'no month before this one'}</div>
						{/if}
					{/each}
					{#if b.month}
						{#each b.shares.filter((s) => !b.accounts.some((a) => a.name === s.name)) as s (s.name)}
							<div class="row" title="press + and type value {s.name} 1250"><span class="name">{s.name}</span><span class="hint">type its value</span><span>–</span></div>
						{/each}
					{/if}
				</div>
				{#if b.months.length > 1}
					{#if more}
						{#each b.months.slice(1) as m (m.month)}<div class="hint" title={m.month}>{name(m.month)}&nbsp; in {usd(m.in)}, out {usd(m.out)}</div>{/each}
					{/if}
					{@render fold(`${b.months.length - 1} before`)}
				{/if}
			{/if}
		</div>
	{:else}
		<Status p={data} />
	{/if}
</Panel>

{#snippet strip()}
	{#each b ? tabs : [] as [key, label, value] (key)}
		<button class="cell" class:on={face === key} aria-pressed={face === key} onclick={() => ((tab = key), (more = false))}>{label}{#if value}<span class="muted">&nbsp;{value}</span>{/if}</button>
	{/each}
	{#if b}
		<button class="cell end" aria-label="Type a rule" title="Type a rule" aria-expanded={typing || empty} onclick={() => ((typing = empty || !typing), queueMicrotask(() => input?.focus()))}>+</button>
		<button class="cell" onclick={() => picker?.click()} title="Wealthsimple's activity export of all your chequing accounts, as CSV. You can also drop it on this panel.">upload</button>
		<input bind:this={picker} type="file" accept=".csv" hidden onchange={(e) => upload(e.currentTarget.files)} />
	{/if}
{/snippet}

{#snippet branch(line: string, to: string, why: string, value: string)}
	<div class="row">
		<span class="muted" aria-hidden="true">&nbsp;{line}──</span>
		<span class="name">{to}</span>
		<span class="hint">{why}</span>
		<span>{value}</span>
	</div>
{/snippet}

{#snippet fold(label: string)}
	<button class="more" aria-expanded={more} onclick={() => (more = !more)}>{more ? 'less' : `+${label}`}</button>
{/snippet}

<style>
	.body {
		min-height: 100%;
		font-family: var(--font-data);
		font-size: 0.75rem;
	}

	.cell {
		padding: 0.2rem 0.5rem 0.25rem;
		border: 0;
		border-right: 1px solid var(--rule);
		font-family: var(--font-data);
		font-size: 0.75rem;
		line-height: 1.3;
		white-space: nowrap;
	}

	.cell:first-child {
		padding-left: 1rem;
	}

	.cell:last-of-type {
		padding-right: 1rem;
		border-right: 0;
	}

	.cell.end {
		margin-left: auto;
		border-left: 1px solid var(--rule);
	}

	.cell:not(.on):hover {
		background: var(--sheet);
	}

	.cell.on .muted {
		color: inherit;
	}

	/* In a narrow tile only the tab on show keeps its amount, so that the cells stay on one line. */
	@container strip (max-width: 23rem) {
		.cell:not(.on) .muted {
			display: none;
		}
	}

	.rows {
		display: grid;
		grid-template-columns: fit-content(11rem) minmax(0, 1fr) auto auto;
		gap: 0.2rem 0.6rem;
	}

	.tree {
		grid-template-columns: auto fit-content(8rem) minmax(0, 1fr) auto;
	}

	.held {
		grid-template-columns: fit-content(8rem) minmax(0, 1fr) auto;
	}

	.row {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
		align-items: center;
	}

	/* The amounts: what comes after the name and the gauge or the reason. */
	.row > :last-child,
	.row > :nth-child(3) {
		text-align: right;
	}

	.tree .row > :nth-child(3) {
		text-align: left;
	}

	.row > .err {
		grid-column: span 2;
		justify-self: end;
	}

	.title > .name,
	.cost > .name,
	.tree .from {
		grid-column: span 2;
	}

	.title > :not(.muted) {
		font-weight: 700;
	}

	.title:not(:first-child),
	.cost {
		margin-top: 0.3rem;
	}

	.cost,
	.hint {
		color: var(--mute);
	}

	.mark {
		color: var(--signal);
	}

	.name,
	.row > .hint {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.rows > .hint {
		grid-column: 1 / -1;
	}

	form {
		display: flex;
		margin-bottom: 0.5rem;
	}

	.body > .err {
		margin-bottom: 0.4rem;
	}

	input {
		flex: 1;
		min-width: 0;
		font: inherit;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li {
		padding: 0.15rem 0;
		border-bottom: 1px solid var(--track);
	}

	.shop,
	.account {
		padding: 0;
		border: 0;
		text-align: left;
	}

	.shop {
		display: flex;
		align-items: center;
		width: 100%;
		gap: 0.6rem;
	}

	.shop .name {
		flex: 1;
	}

	.amount {
		min-width: 8ch;
		text-align: right;
	}

	.kinds {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin: 0.3rem 0;
	}

	.more {
		margin-top: 0.4rem;
		padding: 0.05rem 0.5rem;
	}
</style>
