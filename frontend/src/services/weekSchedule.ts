/**
 * A week of dated meetings, laid out — the arithmetic under the calendar, with no React in it.
 *
 * Brought over from the SCEN Student Hub, where a student reads their own week. Here the
 * same grid is read about other people — a student, a teacher, a course, one CRN — and in
 * places of very different widths, so the helpers know nothing about who is being looked at
 * or how wide the page is: dates, minutes, weeks and lanes, and nothing else.
 */

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** What a coordinator has said about one dated class, when they have said anything. */
export type SessionNote = {
  kind: "cancelled" | "covered";
  coverTeacherName: string;
  note: string;
  /**
   * Whose week this is being read on.
   *
   * A cover is one fact with two sides. On the week of the teacher who was down for the
   * class, the name is who took it — "covered by Dr Kaur". On the week of the person who
   * stood in, the same fact is "covering for Dr Maaz", and `coverTeacherName` carries the
   * OTHER name. Without this the stand-in's week would show them covering for themselves.
   */
  standingIn?: boolean;
};

/** One dated meeting of a CRN, as the registrar's sweep holds it. */
export type Session = {
  crn: string;
  /** The portal term the sweep files it under. */
  termCode?: string;
  /** ISO date. */
  date: string;
  /** HH:MM. */
  start: string;
  end: string;
  room: string;
  /** Cancelled, or covered by somebody else — said on the CRN's calendar. */
  change?: SessionNote;
};

export type PlacedSession = Session & {
  /** Runs into another session of the same calendar on the same day. */
  clashes: boolean;
  /**
   * A clash the calendar knows is one, not just an overlap: the Semester plan's same teacher,
   * same room or students in common. Red, as the box a drag shows there (user, 16 Dec 2026),
   * and listed on the class's flag, first; an overlap elsewhere (two parallel groups) stays amber.
   */
  clashMust?: boolean;
  /**
   * Drawn where a change would put it, while the change is being asked about — the semester
   * plan's "this class, the following ones, or all of them?" — so a dropped class stays
   * where it was dropped instead of jumping back until the question is answered.
   */
  tentative?: boolean;
  /**
   * A teacher's wish this class breaks, or a period binding everybody (Ramadan): red for a
   * Must, amber for a Would like, with the words for the hover. Drawn as a flag in the box's
   * corner, apart from the clash outline, so the two are never read as one another.
   */
  wish?: { level: "must" | "would"; said: string };
  /** The exam among its week's sessions, as its course plan says (26 Nov 2026): a small "Exam" tag in the box. */
  exam?: boolean;
  /**
   * Ended earlier by a period with shorter sessions (7 Dec 2026): the words for the hover —
   * "Ramadan: 15 min shorter, usually until 11:30" — and the period's icon in the box's corner,
   * as chosen in the semester's settings (by name: "moon-star") — and `until`, when the class
   * usually ends: the time it loses is drawn after it, dashed, to the usual length.
   */
  shortened?: { said: string; icon?: string; until?: string };
};

/** What the calendar prints about a CRN, and how it paints it. */
export type CalendarCourse = {
  crn: string;
  code: string;
  title: string;
  /** The words in the box. The course code unless the caller has something shorter. */
  label: string;
  /** The group of ours the section stands for — "TD 3" — when the caller knows it. */
  group: string;
  staff: string;
  /** `outline` for a class the person is expected in but the registrar has not registered them for. */
  tone: "solid" | "outline";
  /** A background colour, shared by everything the caller wants read as one thing. */
  color: string;
  /** Whether pressing one of its boxes has somewhere to go — a CRN record of ours. */
  openable: boolean;
};

/** One line of a calendar's legend: a colour, and everything drawn in it. */
export type LegendLine = {
  colorKey: string;
  color: string;
  tone: CalendarCourse["tone"];
  /** The bold words, as in the boxes: the course code, mostly. */
  label: string;
  /** Every section of that colour, said once: "Pre-Calculus 1 G.1-TD, G.4-TD". */
  said: string;
  /** How many sections the colour stands for. */
  sections: number;
};

/**
 * The legend, a line per colour.
 *
 * A course's groups share its colour so the week reads as one course, and the legend used
 * to keep one of them per colour — Samar Ghantous's MATH-001 said G.4-TD and nothing else,
 * though she teaches G.1 on Fridays. Each line now names every section in its colour.
 */
export function legendOf(courses: Iterable<CalendarCourse & { colorKey: string }>): LegendLine[] {
  const held = new Map<string, { first: CalendarCourse & { colorKey: string }; titles: string[]; groups: string[]; sections: number }>();
  for (const course of courses) {
    const line = held.get(course.colorKey) ?? { first: course, titles: [], groups: [], sections: 0 };
    line.sections += 1;
    const title = course.title.trim();
    if (title && !line.titles.includes(title)) line.titles.push(title);
    const group = course.group.trim();
    if (group && !line.groups.includes(group)) line.groups.push(group);
    held.set(course.colorKey, line);
  }
  return [...held.values()].map(({ first, titles, groups, sections }) => {
    const label = first.label || first.code;
    const named = titlesSaid(titles.filter((title) => title !== label));
    // Sections whose titles do not tell them apart are told apart by their groups.
    const said = titles.length > 1 || groups.length < 2 ? named : [named, byNumber(groups).join(", ")].filter(Boolean).join(" · ");
    return { colorKey: first.colorKey, color: first.color, tone: first.tone, label, said, sections };
  });
}

/**
 * Several titles as one phrase, the words they share said once: "Pre-Calculus 1 G.1-TD"
 * and "Pre-Calculus 1 G.4-TD" are "Pre-Calculus 1 G.1-TD, G.4-TD". Titles with nothing in
 * common are listed whole.
 */
export function titlesSaid(titles: string[]): string {
  const sorted = byNumber([...new Set(titles.map((title) => title.trim()).filter(Boolean))]);
  if (sorted.length < 2) return sorted[0] ?? "";
  const words = sorted.map((title) => title.split(/\s+/));
  // Shared words, short of the whole of any title: each keeps at least a word of its own.
  let shared = 0;
  while (shared < Math.min(...words.map((each) => each.length)) - 1 && words.every((each) => each[shared] === words[0][shared])) {
    shared += 1;
  }
  if (!shared) return sorted.join(" · ");
  return `${words[0].slice(0, shared).join(" ")} ${words.map((each) => each.slice(shared).join(" ")).join(", ")}`;
}

function byNumber(values: string[]): string[] {
  return [...values].sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
}

/**
 * Colours that stay apart from each other and from the page's own reds and ambers, which
 * mean something. Ten is more than a week of one person's classes ever needs; a course
 * with more sections than that repeats, and the legend says which is which.
 */
export const COURSE_COLORS = [
  "#1f4e79",
  "#2f6b3d",
  "#8a4b1f",
  "#5b3f8a",
  "#1f7a7a",
  "#9a3c6b",
  "#6b6b1f",
  "#3b5f9a",
  "#b0602a",
  "#4a6b2f",
] as const;

/** One colour per key, in the order the keys are given, so the same keys always paint the same. */
export function assignColors(keys: string[]): Map<string, string> {
  const held = new Map<string, string>();
  for (const key of keys) {
    if (!held.has(key)) held.set(key, COURSE_COLORS[held.size % COURSE_COLORS.length]);
  }
  return held;
}

export function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function parseIsoDate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function toIsoDate(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function isoToday(): string {
  return toIsoDate(new Date());
}

export function formatDayAndMonth(iso: string): string {
  const date = parseIsoDate(iso);
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]}`;
}

export function formatLongDate(iso: string): string {
  const date = parseIsoDate(iso);
  return `${DAY_NAMES[date.getDay()]} ${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

function overlaps(a: Session, b: Session): boolean {
  return a.date === b.date && minutesOf(a.start) < minutesOf(b.end) && minutesOf(b.start) < minutesOf(a.end);
}

/** Sort by day and time, and mark every session that runs into another one. */
export function placeSessions(sessions: Session[]): PlacedSession[] {
  const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || minutesOf(a.start) - minutesOf(b.start));
  return ordered.map((session, index) => ({
    ...session,
    clashes: ordered.some((other, otherIndex) => otherIndex !== index && overlaps(session, other)),
  }));
}

export function mondayOf(date: Date): Date {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

export function shiftWeek(weekStart: Date, weeks: number): Date {
  const next = new Date(weekStart);
  next.setDate(next.getDate() + weeks * 7);
  return mondayOf(next);
}

/** The week to open on: the one holding the next session, or the last one if they are all past. */
export function defaultWeekStart(sessions: Session[], today: string): Date {
  const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
  const next = ordered.find((session) => session.date >= today) ?? ordered[ordered.length - 1];
  return mondayOf(next ? parseIsoDate(next.date) : parseIsoDate(today));
}

/** Monday to Friday, plus Saturday only in a week that uses it. */
export function weekDays(weekStart: Date, sessions: Session[]): string[] {
  const days: string[] = [];
  for (let offset = 0; offset < 6; offset += 1) {
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + offset);
    days.push(toIsoDate(day));
  }
  const saturday = days[5];
  return sessions.some((session) => session.date === saturday) ? days : days.slice(0, 5);
}

/**
 * What a semester's weeks are counted from, as set in Settings → Semesters: any day of its
 * first teaching week, and the Mondays of the weeks it has no classes in — a break, which
 * the timetable does not count.
 */
export type TeachingCalendar = { weekOne: string; without: string[] };

function calendarOf(calendar: TeachingCalendar | string): TeachingCalendar {
  return typeof calendar === "string" ? { weekOne: calendar, without: [] } : calendar;
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Whether the week holding `weekStart` is one the semester has no classes in. */
export function withoutClasses(weekStart: Date, calendar: TeachingCalendar | string): boolean {
  return calendarOf(calendar).without.includes(toIsoDate(mondayOf(weekStart)));
}

/**
 * Which teaching week a week is: 1 for the week `weekOne` falls in, counting on from its
 * Monday; 0 or less before it; null for a week without classes, which is not counted — the
 * week after a break is the next number, as the timetable says it.
 */
export function weekNumber(weekStart: Date, calendar: TeachingCalendar | string): number | null {
  const { weekOne, without } = calendarOf(calendar);
  const first = mondayOf(parseIsoDate(weekOne));
  const monday = mondayOf(weekStart);
  const iso = toIsoDate(monday);
  if (without.includes(iso)) return null;
  // Rounded, not floored: a clock change between the two Mondays is an hour, not a week.
  const counted = Math.round((monday.getTime() - first.getTime()) / WEEK) + 1;
  const skipped = without.filter((day) => day >= toIsoDate(first) && day < iso).length;
  return counted - skipped;
}

/** The Monday of teaching week `week`, stepping over the weeks without classes. */
export function weekStartOf(week: number, calendar: TeachingCalendar | string): Date {
  const { weekOne, without } = calendarOf(calendar);
  let monday = mondayOf(parseIsoDate(weekOne));
  if (week < 1) return shiftWeek(monday, week - 1);
  for (let counted = 0, guard = 0; guard < 400; guard += 1) {
    if (!without.includes(toIsoDate(monday))) {
      counted += 1;
      if (counted === week) return monday;
    }
    monday = shiftWeek(monday, 1);
  }
  return monday;
}

/** "Week 7", "No classes" for a week the semester has none in, "" before Week 1. */
export function weekWords(weekStart: Date, calendar: TeachingCalendar | string): string {
  const number = weekNumber(weekStart, calendar);
  return number === null ? "No classes" : number >= 1 ? `Week ${number}` : "";
}

export function weekLabel(weekStart: Date, sessions: Session[]): string {
  const days = weekDays(weekStart, sessions);
  const format = (iso: string) => {
    const date = parseIsoDate(iso);
    return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
  };
  return `${format(days[0])} – ${format(days[days.length - 1])}`;
}

export function sessionsInRange<T extends Session>(sessions: T[], from: string, to: string): T[] {
  return sessions.filter((session) => session.date >= from && session.date <= to);
}

export function sessionsOnDay<T extends Session>(sessions: T[], day: string): T[] {
  return sessions.filter((session) => session.date === day);
}

/** Today when the week holds it, otherwise the first day of the week with a class in it. */
export function preferredDay(days: string[], sessions: Session[], today: string): string {
  if (days.includes(today)) return today;
  return days.find((day) => sessions.some((session) => session.date === day)) ?? days[0];
}

export type HourBounds = { startMinute: number; endMinute: number };

/**
 * The hours the grid has to show: whole hours around every session, and never less than
 * a teaching day. Read off the sessions rather than fixed, so one tutorial a week is not
 * drawn on twelve hours of empty grid — but never narrower than 08:00–18:00, so two weeks
 * of the same calendar line up.
 */
export function hourBounds(sessions: Session[], atLeast: HourBounds = { startMinute: 8 * 60, endMinute: 18 * 60 }): HourBounds {
  let startMinute = atLeast.startMinute;
  let endMinute = atLeast.endMinute;
  for (const session of sessions) {
    startMinute = Math.min(startMinute, Math.floor(minutesOf(session.start) / 60) * 60);
    endMinute = Math.max(endMinute, Math.ceil(minutesOf(session.end) / 60) * 60);
  }
  return { startMinute: Math.max(0, startMinute), endMinute: Math.min(24 * 60, Math.max(endMinute, startMinute + 60)) };
}

export type Laned<T extends Session> = { session: T; lane: number; lanes: number };

/**
 * Side by side rather than on top of each other.
 *
 * The Hub draws one student's sessions and a clash there is the exception, so a box could
 * simply sit over the other. A course's calendar draws every group's tutorial, four of
 * them in the same Monday slot on purpose, and stacked they would read as one. Each
 * session takes the first lane free when it starts; everything that overlaps, directly or
 * through a chain, shares the same count of lanes so the widths agree across the cluster.
 */
export function laneOut<T extends Session>(sessions: T[]): Laned<T>[] {
  // Longest first among classes starting together, so the long one takes the left lane
  // and the short one beside it frees its lane for whatever follows.
  const ordered = [...sessions].sort((a, b) => minutesOf(a.start) - minutesOf(b.start) || minutesOf(b.end) - minutesOf(a.end));
  const placed: { session: T; lane: number; cluster: number }[] = [];
  const laneEnds: number[] = [];
  let cluster = -1;
  let clusterEnd = -1;
  for (const session of ordered) {
    const start = minutesOf(session.start);
    const end = minutesOf(session.end);
    if (start >= clusterEnd) {
      cluster += 1;
      clusterEnd = end;
      laneEnds.length = 0;
    } else {
      clusterEnd = Math.max(clusterEnd, end);
    }
    let lane = laneEnds.findIndex((free) => free <= start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = end;
    placed.push({ session, lane, cluster });
  }
  const lanesOf = new Map<number, number>();
  for (const entry of placed) lanesOf.set(entry.cluster, Math.max(lanesOf.get(entry.cluster) ?? 0, entry.lane + 1));
  return placed.map(({ session, lane, cluster: own }) => ({ session, lane, lanes: lanesOf.get(own) ?? 1 }));
}

/**
 * The registrar's room strings run words together ("7.113-1st floorLibrary"). Split only
 * at a lower-to-upper boundary, which leaves codes like "5.033/.035" alone.
 */
export function formatRoom(room: string): string {
  return room.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/** "Mon 14 Sep · 08:15–10:15", for a list of classes. */
export function formatShortDateTime(iso: string, start: string, end: string): string {
  const date = parseIsoDate(iso);
  const day = `${DAY_NAMES[date.getDay()]} ${date.getDate()} ${MONTH_NAMES[date.getMonth()]}`;
  return end ? `${day} · ${start.slice(0, 5)}–${end.slice(0, 5)}` : `${day} · ${start.slice(0, 5)}`;
}

/**
 * The periods of a day whose hours run into each other, each group in the order their names
 * stack, top down: the earliest first, the longer first when two start together. Periods side
 * by side are groups of their own, so their names share the top line (user, 8 Dec 2026: the
 * LEA block and Department meeting 1, both on Wednesday afternoons, printed over each other).
 * Indexes into `shades`; anything not a period is left out.
 */
export function nameStacks(shades: { from: string; to: string; tone: string }[]): number[][] {
  const order = shades
    .map((shade, at) => ({ at, from: minutesOf(shade.from), to: minutesOf(shade.to), tone: shade.tone }))
    .filter((shade) => shade.tone === "period" && shade.to > shade.from)
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const stacks: number[][] = [];
  let reach = -1;
  for (const shade of order) {
    if (stacks.length && shade.from < reach) stacks[stacks.length - 1].push(shade.at);
    else stacks.push([shade.at]);
    reach = Math.max(reach, shade.to);
  }
  return stacks;
}
