<script lang="ts">
	import Empty from '#lib/Empty.svelte';
	import Panel from '#lib/Panel.svelte';
	import { now as clock } from '#lib/now.svelte.ts';
	import { poll } from '#lib/poll.svelte.ts';
	import Status from '#lib/Status.svelte';
	import { dur } from '#lib/time.ts';
	import type { Chat, Crew } from '#lib/server/sources/crew.ts';

	let { id }: { id: string } = $props();
	const s = poll<Crew>('/api/crew', 5_000);
	/* Nothing while the feed is down: old rows would read as live. */
	const d = $derived(s.error ? null : s.data);
	const now = $derived(clock(30_000));

	const all = (chats: Chat[]): Chat[] => chats.flatMap((c) => [c, ...all(c.children)]);
	const count = (state: Chat['state']) => all(d?.chats ?? []).filter((c) => c.state === state).length;
	const needs = $derived(count('needs'));

	const MARK: Partial<Record<Chat['state'], string>> = { working: 'live', quiet: 'hatch', needs: 'bad' };
	const WORD: Record<Chat['state'], string> = { working: 'working', quiet: 'quiet', needs: 'needs you', limit: 'usage limit', idle: 'idle', gone: 'gone' };

	const desk = `
   ___________
  |  >_       |
  |           |
  |___________|
 /_____________\\
`;
</script>

{#snippet tree(chats: Chat[])}
	<ul>
		{#each chats as c, i (i)}
			<li>
				<div class="row">
					<span class="mk {MARK[c.state] ?? ''}" title={WORD[c.state]}></span>
					{#if c.link}
						<a class="title" class:bad={c.state === 'needs'} href={c.link} target="_blank" rel="noreferrer" title={c.title}>{c.title}</a>
					{:else}
						<span class="title" class:bad={c.state === 'needs'} title={c.title}>{c.title}</span>
					{/if}
					<span class="side data">{c.model ?? ''}{c.since ? ` ${dur(now - c.since * 1000)}` : ''}</span>
				</div>
				<div class="on data" title={c.on}>{[c.state === 'working' && c.on ? '' : WORD[c.state], c.on, c.where].filter(Boolean).join(' / ')}</div>
				{#if c.children.length}{@render tree(c.children)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<Panel {id} attention={needs > 0} facts={[['working', d && count('working')], ['idle', d && d.idle]]}>
	{#if !d}
		<Status p={s} />
	{:else if d.chats.length}
		{@render tree(d.chats)}
	{:else}
		<Empty drawing={desk} text="no chat at work" />
	{/if}
</Panel>

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* A level down: one hairline from the parent's mark, which each child ticks. */
	ul ul {
		margin-left: 0.27rem;
		border-left: 1px solid var(--rule);
	}

	ul ul > li {
		position: relative;
		padding-left: 0.9rem;
	}

	ul ul > li::before {
		content: '';
		position: absolute;
		top: 0.95rem;
		left: 0;
		width: 0.6rem;
		border-top: 1px solid var(--rule);
	}

	.row {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		padding-top: 0.25rem;
	}

	.title {
		flex: 1;
	}

	.title,
	.on {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	a.title:hover {
		text-decoration: underline;
	}

	.side {
		flex: none;
	}

	.side,
	.on {
		font-size: 0.75rem;
		color: var(--mute);
	}

	.on {
		padding-left: 1.05rem;
	}

	.bad {
		color: var(--signal);
	}
</style>
