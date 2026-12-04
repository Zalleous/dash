<script lang="ts">
	import Panel from '#lib/Panel.svelte';
	import { now as clock } from '#lib/now.svelte.ts';
	import { poll } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import { daysLeft, until } from '#lib/time.ts';
	import type { School } from '#lib/panels/omnivox/data.server.ts';

	let { id }: { id: string } = $props();
	const s = poll<School>('/api/omnivox', 5 * 60_000);
	const d = $derived(s.data);
	const now = $derived(new Date(clock(60_000)));

	const left = (due: string) => daysLeft(due.slice(0, 10), now);
	const day = (date: string) => {
		const n = daysLeft(date, now);
		return n === 0 ? 'today' : n === 1 ? 'tomorrow' : new Date(date + 'T00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }).toLowerCase();
	};
	const ago = $derived(d?.at ? Math.round((now.getTime() - d.at) / 60_000) : null);
	/* Red only for what needs you today: work due today, or a session to log back into. */
	const urgent = $derived(!!d && (d.expired || d.due.some((t) => left(t.due) <= 0)));
</script>

<Panel {id} attention={urgent} facts={[['mio', d && d.unread], ['due', d && d.due.length]]}>
	{#if !d}
		<Status p={s} />
	{:else}
		{#if d.expired}<div class="err">session ended: log in again on omnivox-re</div>{/if}
		{#if d.next}
			<div class="next">
				<span class="when data">{day(d.next.date)} {d.next.start}–{d.next.end}</span>
				<span class="title" title={d.next.title}>{d.next.title}</span>
				{#if d.next.room}<span class="data muted">{d.next.room}</span>{/if}
			</div>
		{/if}
		{#each d.due as t (t.course + t.title + t.due)}
			<div class="row" class:soon={left(t.due) <= 0}>
				<span class="title" title="{t.title}, {t.course}">{t.title} <small class="muted">{t.course}</small></span>
				<span class="left data">{until(left(t.due))}</span>
			</div>
		{/each}
		{#if d.grades.length}
			<dl class="grades">
				{#each d.grades as g (g.course)}
					<dt title={g.course}>{g.course}</dt>
					<dd class="data">{g.pct ?? '–'}{g.pct !== undefined ? '%' : ''}{#if g.mean !== undefined}<small class="muted" title="group average">&nbsp;/ {Math.round(g.mean)}</small>{/if}</dd>
				{/each}
			</dl>
		{/if}
		{#if s.error}<div class="err">{s.error}</div>{/if}
		<div class="muted data stamp">{ago === null ? 'not read yet' : `read ${ago < 1 ? 'just now' : ago < 60 ? `${ago} min ago` : `${Math.round(ago / 60)} h ago`}`}</div>
	{/if}
</Panel>

<style>
	.next,
	.row {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		padding: 0.2rem 0;
	}

	.next {
		padding-bottom: 0.5rem;
		border-bottom: 1px solid var(--rule);
		margin-bottom: 0.3rem;
	}

	.when,
	.left,
	.stamp,
	dd {
		flex: none;
		font-size: 0.75rem;
	}

	.when {
		color: var(--live);
	}

	.title,
	dt {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.left {
		color: var(--mute);
	}

	.soon .left {
		color: var(--signal);
		font-weight: 700;
	}

	.grades {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.15rem 0.8rem;
		margin: 0.5rem 0 0;
		padding-top: 0.5rem;
		border-top: 1px solid var(--rule);
	}

	dd {
		margin: 0;
		text-align: right;
	}

	.stamp {
		margin-top: 0.5rem;
	}
</style>
