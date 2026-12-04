import { cached, service } from "#lib/server/http.ts";

/* omnivox-re's /api/dash: built from its saved Omnivox reads, so polling it never makes the college portal load. */
const omnivox = service("OMNIVOX_URL", "OMNIVOX_TOKEN", (token) => ({
  Authorization: `Bearer ${token}`,
}));

export type School = {
  at?: number;
  expired: boolean;
  next?: {
    date: string;
    start: string;
    end: string;
    title: string;
    room: string;
  };
  due: { title: string; course: string; due: string }[];
  unread: number;
  grades: { course: string; pct?: number; mean?: number }[];
};

export const sources = {
  omnivox: () =>
    cached("omnivox", 5 * 60_000, () => omnivox<School>("/api/dash")),
};
