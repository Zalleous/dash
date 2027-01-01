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
	const held = $derived(bills.reduce((n, y) => n + y.saved, 0));
	const yearly = $derived((b?.need ?? 0) - limits.reduce((n, l) => n + l.amount, 0));
	type Account = NonNullable<typeof b>['accounts'][number];
	const flow = (a: Account) => {
		if (a.month !== b?.month) return `from ${name(a.month)}`;
		if (!a.typed) return `in $${Math.round(sum(a.rows.filter((r) => r.cents > 0)) / 100)}, out $${Math.round(-sum(a.rows.filter((r) => r.cents < 0)) / 100)}`;
		const change = a.balance - (a.past[0]?.balance ?? a.balance);
		return a.past.length ? `${change < 0 ? '' : '+'}${exact(change)} since ${name(a.past[0].month)}` : '';
	};
	const months = (name: string) => {
		const times = b?.shares.find((s) => s.name === name)?.times;
		return times ? ` (${times}x)` : '';
	};
	const short = $derived(b?.accounts.filter((a) => a.short).map((a) => a.name) ?? []);
	const unsorted = $derived(b?.shops.filter((s) => !s.kind) ?? []);
	const kinds = $derived(['income', 'move', ...limits.map((l) => l.name), ...bills.map((y) => y.name)]);

	/* Whole dollars, cut toward zero so that `left` never promises more than there is; exact() where the cents matter. */
	const usd = (cents: number) => `${cents <= -100 ? '-' : ''}$${Math.abs(Math.trunc(cents / 100))}`;
	const exact = (cents: number) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
	const sum = (rows: { cents: number }[]) => rows.reduce((n, r) => n + r.cents, 0);
	const share = (done: number, of: number) => Math.min(100, Math.max(0, (100 * done) / of));

	const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short' });
	/* The name of a YYYY-MM or a YYYY-MM-DD, or of the month n later. */
	const name = (month: string, n = 0) => monthFormat.format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n)).toLowerCase();

	const day = $derived(b?.day ? `${name(b.day)} ${Number(b.day.slice(8))}` : '');

	let text = $state('');
	let error = $state('');
	let note = $state('');
	let more = $state(false);
	let open = $state('');
	/* The account that shows its months and rows, by its place in the list. */
	let look = $state(-1);
	let picker = $state<HTMLInputElement>();
	const send = (body: object) => post('budget', body).then(({ left }) => ((note = left ? `${left} not completed yet, left out` : ''), data.reload()));
	const run = (body: object) => send(body).then(() => (error = ''), (e) => (error = msg(e)));
	const type = () => send({ text }).then(() => (text = error = ''), (e) => (error = msg(e)));
	async function upload(files: FileList | null | undefined) {
		note = '';
		if (files && files.length > 1) error = 'one file at a time: pick all your accounts in one export';
		else if (files?.length) await run({ csv: await files[0].text() });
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

<Panel {id} attention={limits.some((l) => l.done > l.amount)} facts={b?.month ? [['in', usd(b.months[0].in)], ['out', usd(b.months[0].out)]] : []}>
	{#if b}
		<!-- svelte-ignore a11y_no_static_element_interactions (the upload button does the same) -->
		<div class="body" ondragover={(e) => e.preventDefault()} ondrop={(e) => (e.preventDefault(), upload(e.dataTransfer?.files))}>
			{#if !b.month && !limits.length && !bills.length && !b.shares.length}<Empty drawing={DRAWING} text="drop a bank export here, or type limit food 300" />{/if}

			<div class="rows">
				{#if b.month && limits.length}<div class="label">spent in {name(b.month)}</div>{/if}
				{#each limits as l (l.name)}
					{@const over = l.done - l.amount}
					<div class="row" class:bad={over > 0} title="{exact(l.done)} of {exact(l.amount)} spent">
						<span class="name">{#if over > 0}<span aria-hidden="true">✱&nbsp;</span>{/if}{l.name}</span>
						<Gauge value={share(l.done, l.amount)} />
						<span>{over > 0 ? `${exact(over)} over` : `${usd(-over)} left`}</span>
					</div>
					{#if l.usual !== null && Math.abs(l.usual - l.amount) > l.amount / 4}<div class="hint">usually {usd(l.usual)}, the limit is {usd(l.amount)}</div>{/if}
				{/each}

				{#if bills.length}<div class="label">set aside in spending</div>{/if}
				{#each bills as y (y.name)}
					<div class="row" title="{exact(y.saved)} of {exact(y.amount)}">
						<span class="name">{y.name}</span>
						<Gauge value={share(y.saved, y.amount)} />
						<span>{usd(y.saved)} of {usd(y.amount)}</span>
					</div>
					<div class="hint">due in {monthFormat.format(new Date(2000, y.due)).toLowerCase()}{#if y.saved === y.amount}, not paid yet{:else if b.month}, +{exact(y.add)} for {name(b.month, 1)}{/if}</div>
				{/each}

				{#if b.need}
					<div class="label">estimated spending</div>
					<div class="row" title="The limits together, and a twelfth of each yearly bill">
						<span class="name">a month</span>
						<span class="hint">{bills.length ? `${usd(b.need - yearly)} + ${exact(yearly)} bills` : 'all limits'}</span>
						<span>{exact(b.need)}</span>
					</div>
				{/if}

				{#if b.month}
					<div class="label" title="What Main holds, split. Once moved, the next upload takes it into account.">move from main, as of {day}</div>
					{#if b.plan}
						<div class="row">
							<span class="name">spending</span>
							<span class="hint" title="The limits together{held ? ' and the money set aside for bills' : ''}, minus what the account holds">{usd(b.plan.limits - held)}{held ? ` + ${exact(held)}` : ''} {b.plan.left < 0 ? `+ ${exact(-b.plan.left)} over` : `- ${exact(b.plan.left)} left`}</span>
							<span>{exact(b.plan.spending)}</span>
						</div>
						{#each b.plan.parts as p (p.name)}
							<div class="row">
								<span class="name">{p.name}</span>
								{#if p.goal}<Gauge value={share(p.balance, p.goal)} />{:else}<span class="hint">{p.pct}%</span>{/if}
								<span>{exact(p.cents)}</span>
							</div>
							{#if p.goal}<div class="hint">holds {usd(p.balance)} of {usd(p.goal)}{months(p.name)}</div>{/if}
						{/each}
						<div class="row">
							<span class="name">main</span>
							<span class="hint">keeps</span>
							<span>{exact(b.plan.stays)}</span>
						</div>
						{#if b.plan.short}<div class="hint">spending still misses {exact(b.plan.short)}, the next pay adds it</div>{/if}
					{:else if short.length}
						<div class="hint">{short.join(' and ')} held money before this export: type value {short[0]} and its balance in the app</div>
					{:else}
						<div class="hint">sort the rest first, a bill that is due may be in it</div>
					{/if}
					{#if b.missing.length}<div class="hint">no recent rows for {b.missing.join(', ')}: in the export?</div>{/if}

					<div class="label">held on {day}</div>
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
				{:else}
					{#each b.shares as s (s.name)}
						<div class="row"><span class="name">{s.name}</span><span class="hint">{s.goal ? `until ${usd(s.goal)}${months(s.name)}` : ''}</span><span>{s.pct}%</span></div>
					{/each}
				{/if}
			</div>

			<form onsubmit={(e) => (e.preventDefault(), type())}>
				<span aria-hidden="true">+</span>
				<input bind:value={text} placeholder={!limits.length ? 'limit food 300' : !b.shares.length ? 'share project 40' : 'goal emergency 5000'} aria-label="Set a limit, a bill, a share, a goal or a value" title="limit food 300, bill insurance 600 june (once a year), share project 40 (percent), goal emergency 5000 or 6x (months of spending), value investments 1250 (what an account holds now). 0 removes it." maxlength="200" autocomplete="off" autocapitalize="off" enterkeyhint="done" />
				<button type="button" onclick={() => picker?.click()} title="Wealthsimple's activity export of all your chequing accounts, as CSV. You can also drop it on this panel.">upload</button>
				<input bind:this={picker} type="file" accept=".csv" hidden onchange={(e) => upload(e.currentTarget.files)} />
			</form>
			{#if error}<div class="err" role="alert">{error}</div>{/if}
			{#if note}<div class="hint" role="status">{note}</div>{/if}

			{#if b.shops.length}
				<div class="label">{unsorted.length ? `${unsorted.length} to sort` : 'all sorted'}</div>
				<ul>
					{#each more ? b.shops : unsorted as s (s.name)}
						<li>
							<button class="shop" aria-expanded={open === s.name} onclick={() => (open = open === s.name ? '' : s.name)}>
								<span class="amount">{exact(s.cents)}</span>
								<span class="name">{s.name}</span>
								<span class="muted">{s.kind ?? '?'}</span>
							</button>
							{#if open === s.name}
								<div class="hint">{s.rows.map((r) => `${r.day.slice(8)}: ${exact(r.cents)}`).join(', ')}</div>
								<div class="kinds">
									{#each kinds as kind (kind)}
										<button class:on={s.kind === kind} aria-pressed={s.kind === kind} title={kind === 'move' ? 'Between your own accounts: neither spent nor earned' : undefined} onclick={() => run({ shop: s.name, kind }).then(() => (open = ''))}>{kind}</button>
									{/each}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
				{#if b.shops.length > unsorted.length}<button class="more" onclick={() => (more = !more)}>{more ? 'less' : `+${b.shops.length - unsorted.length} sorted`}</button>{/if}
			{/if}

			{#if b.months.length > 1}
				<div class="label">before</div>
				{#each b.months.slice(1) as m (m.month)}
					<div class="past" title={m.month}><span>{name(m.month)}</span><span>in {usd(m.in)}</span><span>out {usd(m.out)}</span></div>
				{/each}
			{/if}
		</div>
	{:else}
		<Status p={data} />
	{/if}
</Panel>

<style>
	.body {
		min-height: 100%;
		font-family: var(--font-data);
		font-size: 0.75rem;
	}

	.rows {
		display: grid;
		grid-template-columns: fit-content(7rem) minmax(0, 1fr) auto;
		gap: 0.25rem 0.6rem;
	}

	.row {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
		align-items: center;
	}

	.row > :last-child {
		text-align: right;
	}

	.row.bad {
		--gauge: var(--signal);
		color: var(--signal);
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.label,
	.hint {
		color: var(--mute);
	}

	.label {
		margin-top: 0.4rem;
	}

	.label:first-child {
		margin-top: 0;
	}

	.rows > .label,
	.rows > .hint {
		grid-column: 1 / -1;
	}

	form {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.8rem 0 0.5rem;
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

	.past {
		display: grid;
		grid-template-columns: 4ch 1fr 1fr;
		gap: 0.6rem;
	}

	.more {
		margin-top: 0.4rem;
		padding: 0.05rem 0.5rem;
	}
</style>
