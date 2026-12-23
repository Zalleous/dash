import { service } from '#lib/server/http.ts';

/* The feed of a milestone runner on another host: the chats at work and the runs, names and states only. Times are in
   epoch seconds. */
const api = service('CREW_URL', 'CREW_TOKEN', (token) => ({ Authorization: `Bearer ${token}` }));

export type Chat = {
	title: string;
	state: 'working' | 'quiet' | 'needs' | 'limit' | 'idle' | 'gone';
	model: string | null;
	since: number | null;
	on: string | null;
	where: string | null;
	link: string | null;
	children: Chat[];
};
export type Task = { id: string; title: string; state: 'waiting' | 'working' | 'committed' | 'done' | 'failed'; guess: boolean };
export type Milestone = {
	id: string;
	title: string;
	state: 'waiting' | 'working' | 'checking' | 'judging' | 'merging' | 'passed' | 'accepted' | 'needs';
	why: string | null;
	after: string[];
	started: number | null;
	finished: number | null;
	asks: boolean;
	cost: number | null;
	tasks: Task[];
};
export type Run = {
	id: string;
	name: string;
	project: string;
	status: 'running' | 'paused' | 'finished' | 'ended';
	started: number;
	finished: number | null;
	milestones: Milestone[];
};
/* A plan that starts by itself once the runs before it on the same project are over. */
export type Queued = { id: string; name: string; project: string; milestones: { id: string; title: string }[] };
export type Crew = { at: number; limit: number | null; chats: Chat[]; idle: number; runs: Run[]; queued: Queued[] };

export const crew = () => api<Crew>('/api/crew');
