import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeftRight, ArrowRightCircle, Check, ChevronDown, ClipboardList, EyeOff, GraduationCap, MinusCircle, ShieldCheck, Undo2, UserMinus, Wand2, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { CommentThread } from "@/components/CommentThread";
import { CrnRecord } from "@/components/CrnRecord";
import { InfoTip } from "@/components/InfoTip";
import { Modal } from "@/components/Modal";
import { PlaceInBlock } from "@/components/PlaceInBlock";
import { SelectMenu } from "@/components/SelectMenu";
import { SectionTimetable, type TimetableEntry } from "@/components/SectionTimetable";
import { subRowLabel } from "@/services/courseCards";
import {
  STATUS_FIELD,
  STATUS_OPTIONS,
  arrivalsFor,
  describeWarning,
  labelOf,
  remedyFor,
  rulesFor,
  warningsForCohort,
  type Change,
  type Options,
  type Warning,
} from "@/services/discrepancies";
import { type Elective, type Mismatch, describeMismatch, fetchActiveCrns, fetchRegistrationCheck, fetchRegistrations, fetchTermLinks, type ActiveCrn, registerRow } from "@/services/portalLists";
import { fetchExemptionReasons } from "@/services/exemptionReasons";
import { otherGroupsOf, placementsOf, studentTimetable } from "@/services/personTimetable";
import { fetchPublication } from "@/services/publication";
import { clashesIn } from "@/services/publicationView";
import { clashKey } from "@/services/groupFill";
import { allChanges, historyFor, type PullHistory } from "@/services/pullHistory";
import { copyTable } from "@/services/copyCells";
import { CHANGE_COLUMNS, changesRows, noteChanges, registrationChanges } from "@/services/registrationChanges";
import { reconcile } from "@/services/registrationLists";
import type { StudentRow } from "@/services/rosterView";
import { fetchSchema } from "@/services/scenRosters";
import {
  type CatalogueGroup,
  type CatalogueScope,
  type Cohort,
  assignStudents,
  clearApproval,
  clearExemption,
  describeHistory,
  fetchApprovals,
  fetchAssignmentMajors,
  fetchAssignments,
  fetchCatalogue,
  fetchDiscrepancyRules,
  fetchExemptions,
  fetchStudentHistory,
  parentsOf,
  setApproval,
  setExemption,
} from "@/services/studentDatabase";
import { fetchTimetableTerms } from "@/services/timetables";
import { afterPlacement } from "@/services/afterPlacement";

/*
 * The portal's fields, sorted into the questions a coordinator actually asks. Anything
 * not named here is still shown, folded away, so nothing the portal said is lost.
 */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Programme", keys: ["MAJOR_CODE_DESC", "MAJOR_CODE", "PROGRAM_CODE", "PROGRAM_DESC", "YEARLEVEL_CODE", "LEVEL_CODE", "DEPT_DESC", "DEPT_CODE", "COLLEGE_CODE", "COLLEGE_DESC", "CAMPUS_CODE"] },
  { title: "Status", keys: ["STST_CODE", "STST_DESC", "ESTS_CODE", "ESTS_DESC", "STYP_DESC", "STYP_CODE", "TERM_CODE", "RE_COURSES_COUNT", "ABSENCE_PER"] },
  { title: "Contact", keys: ["PSUAD_EMAIL", "MOBILE_NO", "FIRST_NAME", "LAST_NAME"] },
];
const NAMED = new Set(GROUPS.flatMap((group) => group.keys).concat(["FULL_NAME", "SPRIDEN_ID"]));

const LABELS: Record<string, string> = {
  STST_DESC: "student status",
  ESTS_DESC: "enrolment status",
  MAJOR_CODE: "major code",
  PROGRAM_DESC: "programme",
  DEPT_DESC: "department",
  DEPT_CODE: "department code",
  COLLEGE_CODE: "college",
  LEVEL_CODE: "level",
  CAMPUS_CODE: "campus",
  STYP_DESC: "student type",
  STYP_CODE: "student type code",
  TERM_CODE: "term",
  RE_COURSES_COUNT: "registered courses",
  ABSENCE_PER: "absence %",
  FIRST_NAME: "first name",
  LAST_NAME: "last name",
  MOBILE_NO: "mobile",
};

function nameOf(field: string): string {
  const label = LABELS[field] ?? labelOf(field);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Everything this application knows about one student, on one screen.
 *
 * Read top to bottom the way the question is asked: who they are, what the portal says
 * about them, where the department put them, what the registrar actually registered, and
 * what has changed. The portal's facts are this browser's — the server holds no name —
 * and the record says so once rather than on every line.
 */
export function StudentRecord({
  open,
  row,
  cohorts,
  history,
  semester = "",
  onClose,
}: {
  open: boolean;
  row: StudentRow;
  cohorts: Cohort[];
  history: PullHistory;
  /** The semester the page that opened it has on screen: "Place in every set" places in it. */
  semester?: string;
  onClose: () => void;
}) {
  const cohortId = row.cohortId ?? "";
  const cohort = cohorts.find((candidate) => candidate.id === cohortId) ?? null;
  /*
   * The record modal is where a student's groups are proposed, because it is the only
   * surface organised BY STUDENT — every other one is organised by set or by cohort — and
   * a student arriving mid-term is a question about one person, not about a set.
   */
  const [placing, setPlacing] = useState(false);
  const registrations = useQuery({
    queryKey: ["registrations", row.studentId],
    queryFn: () => fetchRegistrations(row.studentId),
    enabled: open,
    retry: false,
  });
  const check = useQuery({
    queryKey: ["registration-check", cohortId],
    queryFn: () => fetchRegistrationCheck(cohortId),
    enabled: open && Boolean(cohortId),
    retry: false,
  });
  /*
   * The electives a coordinator has approved for them, and everything the server has seen
   * happen to them. Both live on the server, so every coordinator reads the same.
   */
  const approvals = useQuery({
    queryKey: ["approvals", row.studentId],
    queryFn: () => fetchApprovals(row.studentId),
    enabled: open,
    retry: false,
  });
  const serverHistory = useQuery({
    queryKey: ["student-history", row.studentId],
    queryFn: () => fetchStudentHistory(row.studentId),
    enabled: open,
    retry: false,
  });
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, enabled: open });
  // The register says which CRN hangs from which, which is what lets the list below read
  // as courses with their sections rather than as a flat pile of numbers.
  const register = useQuery({ queryKey: ["active-crns", ""], queryFn: () => fetchActiveCrns(), enabled: open, retry: false });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, enabled: open, retry: false });
  /*
   * With the sets shared across cohorts, or a language group is invisible here.
   *
   * A set open to every cohort lives on one cohort's row — the languages under Foundation
   * Year — so asking for L2's catalogue alone returned nothing to match an L2 student's
   * language placement against, and the group was silently dropped from this page while
   * the Students table, which reads them straight from the server, showed it. It also
   * left the registration check below judging them against half their groups.
   */
  /*
   * And the semester's own, when the page that opened the record is on one: their cohort is
   * that semester's, and a student who moved from L1 to L2 for Semester 2 was read against
   * L2's Semester 1 sets, which they were never in.
   */
  const catalogue = useQuery({
    queryKey: ["catalogue", cohortId, semester],
    queryFn: () => fetchCatalogue(cohortId, semester || undefined),
    enabled: open && Boolean(cohortId),
  });
  // Their registrations of that semester's portal term, for the same reason; every term's
  // when the record is not about one semester, or its semester is linked to no term.
  const semesterTerm = (semester && links.data?.[semester]) || "";
  const theirRegistrations = (registrations.data ?? []).filter((entry) => !semesterTerm || entry.termCode === semesterTerm);
  const assignments = useQuery({
    queryKey: ["assignments", cohortId],
    queryFn: () => fetchAssignments(cohortId),
    enabled: open && Boolean(cohortId),
  });
  // Which sub-row each placement took: a mathematician in CM 1 reads the maths cells.
  const subRows = useQuery({
    queryKey: ["assignment-majors", cohortId],
    queryFn: () => fetchAssignmentMajors(cohortId),
    enabled: open && Boolean(cohortId),
  });

  // The rules, judged for this one student: the same engine as the Cohorts page, on one row.
  const rules = useQuery({ queryKey: ["discrepancy-rules"], queryFn: fetchDiscrepancyRules, enabled: open });
  const schema = useQuery({ queryKey: ["portal-schema"], queryFn: fetchSchema, enabled: open, staleTime: 60_000 });
  const [changes, setChanges] = useState<Change[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void allChanges().then((held) => {
      if (live) setChanges(held.get(row.studentId) ?? []);
    });
    return () => {
      live = false;
    };
  }, [open, row.studentId]);
  const judged = useMemo(() => {
    if (!rules.data || !changes) return null;
    const options: Options = (field) =>
      field === STATUS_FIELD
        ? STATUS_OPTIONS
        : (schema.data?.fields.find((candidate) => candidate.key.toUpperCase() === field)?.options ?? []);
    const now = { ...row.portal, [STATUS_FIELD]: row.status };
    const placed = [{ studentId: row.studentId, cohortId: row.cohortId, cohortSince: row.cohortSince }];
    const current = () => now;
    const changesOf = () => changes;
    const own = cohort
      ? warningsForCohort({ cohort, students: placed, rules: rulesFor(rules.data, cohort.id), current, changes: changesOf, options }).filter(
          (warning) => warning.kind !== "no_baseline",
        )
      : [];
    // The other direction: a cohort they belong to by its expectations, that they are not
    // in — where that cohort has a rule asking to know.
    // In the semester this record is about, where they are in this cohort.
    const arrivals = cohorts
      .filter((candidate) => candidate.id !== row.cohortId)
      .flatMap((candidate) =>
        arrivalsFor({ cohort: candidate, rules: rulesFor(rules.data, candidate.id), students: placed, current, changes: changesOf, options }).map(
          (arrival) => ({ ...arrival, cohort: candidate, nowIn: row.cohortName }),
        ),
      );
    return { own, arrivals };
  }, [rules.data, schema.data, changes, row, cohort, cohorts]);

  const termName = (termId: string) => (terms.data ?? []).find((term) => term.id === termId)?.name ?? termId;
  const held = assignments.data?.[row.studentId] ?? {};
  const onSubRow = subRows.data?.[row.studentId] ?? {};
  /** "doesn't go with TD 2", for a group of a linked set that does not go with their group in that set. */
  const misfitOf = (scope: CatalogueScope, group: CatalogueGroup): string => {
    if (scope.kind !== "nested") return "";
    const parent = (catalogue.data?.scopes ?? []).find((candidate) => candidate.id === scope.parentScopeId);
    const theirs = parent ? held[parent.id] : "";
    if (!parent || !theirs || parentsOf(group).includes(theirs)) return "";
    return `doesn't go with ${parent.code} ${parent.groups.find((candidate) => candidate.id === theirs)?.label ?? "?"}`;
  };
  // Their groups, set by set, and the CRNs each comes to — see services/personTimetable.
  const placements = placementsOf(catalogue.data?.scopes ?? [], held, onSubRow);
  const client = useQueryClient();
  const registered = new Set(theirRegistrations.filter((r) => r.status === "in_portal").map((r) => r.crn));
  /*
   * Which of their group's courses this student does not take.
   *
   * A course they hold credit for elsewhere, or have already passed. Without it the
   * register reports them as missing from a section that was never theirs to be in, in the
   * same words it uses for a real fault.
   */
  const exemptions = useQuery({
    queryKey: ["exemptions", cohortId ?? ""],
    queryFn: () => fetchExemptions(cohortId ?? ""),
    enabled: open && Boolean(cohortId),
  });
  const excused = useMemo(
    () =>
      new Set(
        (exemptions.data ?? [])
          .filter((entry) => entry.studentId === row.studentId)
          .map((entry) => entry.courseId),
      ),
    [exemptions.data, row.studentId],
  );
  // Why, where a reason was given: "LEA track". The words the list offered on the day.
  const reasonOf = (courseId: string) =>
    (exemptions.data ?? []).find((entry) => entry.studentId === row.studentId && entry.courseId === courseId)?.reason ?? "";
  // The reasons Settings keeps, offered on the Exempt button.
  const reasons = useQuery({ queryKey: ["exemption-reasons"], queryFn: fetchExemptionReasons, enabled: open, retry: false });
  /*
   * Exempt from a course, or from one set's part of it.
   *
   * The whole course by default: "not taking PHYS-125" is its lecture, its tutorial and its
   * practical at once, and marked one set at a time a student was still chased for the set
   * nobody had got round to. But a student may take the lecture and the tutorial and not
   * the practical, so one set's part can be chosen instead — and the register then judges
   * that part alone.
   *
   * Undone the way it was given: a whole course comes back whole; one part, that part.
   */
  const courseIdsOf = (courseCode: string) => [
    ...new Set(placements.flatMap((placement) => placement.crns).filter((cell) => cell.courseCode === courseCode).map((cell) => cell.courseId)),
  ];
  const exempt = useMutation({
    mutationFn: async ({ courseCode, courseId, on, whole = true, reason = "" }: { courseCode: string; courseId: string; on: boolean; whole?: boolean; reason?: string }) => {
      const every = courseIdsOf(courseCode);
      const wholeNow = every.length > 0 && every.every((id) => excused.has(id));
      const touched = on ? (whole ? every : [courseId]) : wholeNow ? every : [courseId];
      for (const id of touched) {
        if (on) await setExemption(row.studentId, id, reason);
        else await clearExemption(row.studentId, id);
      }
    },
    onSuccess: () => {
      // This cohort's, and the tables' list of everybody's.
      void client.invalidateQueries({ queryKey: ["exemptions"] });
      void client.invalidateQueries({ queryKey: ["course-cards"] });
      // This cohort's verdict, not every cohort's: a student belongs to one, and the
      // register's answer is the slowest thing the server builds. Asking for all four
      // put the next click behind three answers nobody was waiting for.
      void client.invalidateQueries({ queryKey: ["registration-check", cohortId] });
    },
  });
  /*
   * Taking them out of one group, from the group itself.
   *
   * It could only be done from the Students table: tick the row, "Take out of groups", and
   * then it was every group of a semester at once. Here it is one set, the one pressed on,
   * and asked once more in words before it happens — the rest of their groups stay.
   */
  const [leaving, setLeaving] = useState("");
  const takeOut = useMutation({
    mutationFn: async (scopeId: string) => {
      const report = await assignStudents(scopeId, [row.studentId], null);
      if (report.skipped.includes(row.studentId)) throw new Error("That set belongs to another cohort, so they were left in it.");
    },
    onSuccess: () => {
      setLeaving("");
      afterPlacement(client);
      // Which sub-row they sat on goes with the group.
      void client.invalidateQueries({ queryKey: ["assignment-majors"] });
    },
  });
  /*
   * Moving them to another group of the same set, from the group itself — the other half
   * of taking them out, and the more usual one: a student is rarely taken out of TD 1 to
   * sit in no TD. The group, or a sub-row of it where it has several, as the set has them.
   */
  const [moving, setMoving] = useState("");
  /*
   * The group chosen to move them to, before it is done. Choosing is not moving: the
   * choice is said back with what it would clash with, and the move waits for the button.
   */
  const [target, setTarget] = useState("");
  const move = useMutation({
    mutationFn: async ({ scopeId, target }: { scopeId: string; target: string }) => {
      const [groupId, majorId] = target.split("|");
      const report = await assignStudents(scopeId, [row.studentId], groupId, majorId ? { [row.studentId]: majorId } : {});
      if (report.skipped.includes(row.studentId)) throw new Error("That set belongs to another cohort, so they were left where they are.");
    },
    onSuccess: () => {
      setMoving("");
      setTarget("");
      afterPlacement(client);
      void client.invalidateQueries({ queryKey: ["assignment-majors"] });
    },
  });
  /** Every other place in the set they could sit: each group, or each sub-row of a group that has them. */
  /*
   * Which groups meet at the same hour, for the set a group is being changed in: the same
   * report "Place in every set…" warns from, read only once somebody opens the list.
   */
  const movingTerm = (catalogue.data?.scopes ?? []).find((scope) => scope.id === moving)?.termId ?? "";
  const publication = useQuery({
    queryKey: ["publication", movingTerm],
    queryFn: () => fetchPublication(movingTerm),
    enabled: open && Boolean(movingTerm),
    retry: false,
  });
  const clashing = useMemo(() => {
    const keys = new Set<string>();
    for (const clash of publication.data && cohortId ? clashesIn(publication.data, cohortId) : []) {
      if (clash.groups.length === 2) keys.add(clashKey(clash.groups[0].id, clash.groups[1].id));
    }
    return keys;
  }, [publication.data, cohortId]);
  /** "TD 2, PHIL-TD 1": the groups they hold in their other sets that this one meets at the same hour as. */
  const clashesWith = (scope: CatalogueScope, groupId: string): string =>
    Object.entries(held)
      .filter(([scopeId, other]) => scopeId !== scope.id && other && clashing.has(clashKey(groupId, other)))
      .map(([scopeId, other]) => {
        const theirs = (catalogue.data?.scopes ?? []).find((candidate) => candidate.id === scopeId);
        const label = theirs?.groups.find((candidate) => candidate.id === other)?.label;
        return theirs && label ? `${theirs.code} ${label}` : "";
      })
      .filter(Boolean)
      .join(", ");
  const movesIn = (scope: CatalogueScope, current: { groupId: string; majorId: string }) =>
    scope.groups.flatMap((group) => {
      const majors = group.majors ?? [];
      const places = majors.length
        ? majors.map((major) => ({
            value: `${group.id}|${major.id}`,
            label: subRowLabel(group.label, major.program, majors.length),
            seats: major.seats,
            taken: major.assigned,
          }))
        : [{ value: `${group.id}|`, label: group.label, seats: group.capacity, taken: group.assigned }];
      return places
        .filter((place) => place.value !== `${current.groupId}|${current.majorId}` && place.value !== `${current.groupId}|`)
        .map((place) => {
          // Seats left where they are this cohort's to count; a shared set's seats are everybody's.
          const seats = !place.seats ? "no seats" : scope.openToAll ? `${place.seats} seats` : `${Math.max(0, place.seats - place.taken)} free`;
          return {
            value: place.value,
            label: place.label,
            badge: seats,
            badgeTone: !place.seats || (!scope.openToAll && place.seats - place.taken <= 0) ? ("bad" as const) : ("muted" as const),
          };
        });
    });
  /*
   * Approving an elective: the register's *outside* verdict on this course goes away for
   * this student, for everybody who looks, and the History card says whose decision it was.
   */
  const approve = useMutation({
    mutationFn: async ({ termCode, courseCode, on }: { termCode: string; courseCode: string; on: boolean }) => {
      if (on) await setApproval(row.studentId, termCode, courseCode);
      else await clearApproval(row.studentId, termCode, courseCode);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["approvals", row.studentId] });
      void client.invalidateQueries({ queryKey: ["registration-check", cohortId] });
      void client.invalidateQueries({ queryKey: ["student-history", row.studentId] });
    },
  });
  /*
   * The two lists side by side: what the groups come to, and what the registrar has.
   *
   * Everything worth knowing about a registration is the difference between them, and it
   * used to have to be assembled by eye from a list of groups on one side of the page and
   * a list of courses on the other, with the warnings folded in among the courses.
   */
  const lines = reconcile(placements, theirRegistrations);
  // What the portal has them in that no group of theirs gives them.
  const notOurs = lines.filter((line) => !line.ours && line.portal);
  /*
   * Another group's section of a set they ARE in — placed in RDNS 10, registered in RDNS 9's.
   * Read under that set, where the group it should be is, not at the foot among the
   * electives: it is the registrar's half of a move, not a course from somewhere else.
   */
  const inOtherGroup = new Map(
    placements.map((placement) => {
      const others = otherGroupsOf(placement);
      return [
        placement.scope.id,
        notOurs.filter((line) => others.has(line.crn)).map((line) => ({ line, group: others.get(line.crn) ?? "" })),
      ] as const;
    }),
  );
  const underASet = new Set([...inOtherGroup.values()].flatMap((found) => found.map(({ line }) => line.crn)));
  const outside = notOurs.filter((line) => !underASet.has(line.crn));
  /*
   * Who teaches a CRN, as the portal has it: from their own registration in it, else from
   * the register's list of CRNs — a section they are not registered in still has a teacher.
   */
  const portalTeacherOf = new Map(theirRegistrations.map((entry) => [entry.crn, entry.teacherName ?? ""]));
  const portalTeacher = (crn: string) => portalTeacherOf.get(crn) || inRegister(crn)?.teacherName || "";
  /*
   * An elective's approval sits on its own row, not in a second list under the table: the
   * course, who approved it and when, and the way to withdraw it, where the registration
   * is. An approval for a course they are no longer registered in keeps a row of its own.
   */
  const approvalOf = (courseCode: string) =>
    (approvals.data ?? []).find((approval) => approval.courseCode.toUpperCase() === courseCode.toUpperCase()) ?? null;
  const approvedAlone = (approvals.data ?? []).filter(
    (approval) => !notOurs.some((line) => line.courseCode.toUpperCase() === approval.courseCode.toUpperCase()),
  );
  const approvedSaid = (approval: NonNullable<ReturnType<typeof approvalOf>>, registeredToo: boolean) => (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {/* The way to withdraw it goes with the word it withdraws, never on a line of its own. */}
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[#2f6b3d]">
        <ShieldCheck size={11} aria-hidden="true" /> approved
        <button
          type="button"
          disabled={approve.isPending}
          title={`Withdraw the approval of ${approval.courseCode}`}
          aria-label={`Withdraw the approval of ${approval.courseCode}`}
          onClick={() => approve.mutate({ termCode: approval.termCode, courseCode: approval.courseCode, on: false })}
          className="rounded p-0.5 text-[#98a2b3] hover:bg-[#f2f4f7] hover:text-[#a6292f]"
        >
          <X size={12} aria-hidden="true" />
        </button>
      </span>
      <span className="text-[#98a2b3]">
        {approval.approvedByName || approval.approvedBy ? `by ${approval.approvedByName || approval.approvedBy}` : ""}
        {approval.approvedAt
          ? ` · ${new Date(approval.approvedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
          : ""}
        {registeredToo ? "" : " · not registered"}
      </span>
    </span>
  );
  // The semester the page that opened the record is on, when it says: a student's Semester 1
  // findings are no answer about Semester 2.
  const inSemester = (termId: string) => !semester || termId === semester;
  const mismatches: Mismatch[] = (check.data?.mismatches ?? []).filter(
    (mismatch) => mismatch.studentId === row.studentId && inSemester(mismatch.termId),
  );
  /*
   * What the rows cannot show. Every registration is a row — under its group, or outside
   * them — and every section of their groups is a row; so a verdict about those says
   * nothing the table has not. A clash of hours, two groups of one set at once, and a
   * section we expect that is no row of theirs are the ones left to say in words.
   */
  const rowCrns = new Set(placements.flatMap((placement) => placement.crns.map((cell) => cell.crn)).filter(Boolean));
  const unseen = mismatches.filter(
    (warning) =>
      warning.kind === "collides" || warning.kind === "doubled" || warning.expected.some((crn) => !rowCrns.has(crn)),
  );
  /*
   * The courses they take outside their cohort's groups, by CRN.
   *
   * Not a fault and not a warning — sport, a language another department runs. The table
   * below draws them apart from the rest rather than calling them "no group of theirs",
   * which is true and reads as an accusation.
   */
  const theirElectives = (check.data?.electives ?? []).filter(
    (elective) => elective.studentId === row.studentId && inSemester(elective.termId),
  );
  const electiveOf = new Map<string, { courseCode: string; status: Elective["status"]; termCode: string }>();
  for (const elective of theirElectives) {
    for (const crn of elective.crns) {
      electiveOf.set(crn, { courseCode: elective.courseCode, status: elective.status, termCode: elective.termCode });
    }
  }
  /*
   * Whether the check actually looked at THIS student, rather than merely not complaining.
   *
   * A student the registrations pull did not return is skipped by the check — deliberately,
   * since there is nothing to hold them against — and used to come out the far end looking
   * exactly like a student whose registrations were perfect. The coverage names them, so
   * the difference can be said out loud.
   */
  const seenByTheCheck = (check.data?.coverage ?? []).some(
    (term) => inSemester(term.termId) && term.judged > 0 && !term.skipped.includes(row.studentId),
  );
  /*
   * A class on the calendar opens its CRN's record, where the register holds one. An
   * elective of another department is drawn — it is where the student will be — but is
   * nothing of ours to open.
   */
  /*
   * This student's share of the registrar's worklist.
   *
   * The same two builders the Cohorts page uses, over the verdicts and warnings already
   * on screen — so a record and the table can never hand the registrar different lines
   * for the same person. The name and year are this one student's, which is all a
   * one-student copy needs.
   */
  const myChanges = [
    ...registrationChanges(mismatches, () => row.name, cohort?.name ?? "", () => row.yearLevel),
    ...noteChanges(judged?.own ?? [], () => row.name, cohort?.name ?? "", () => row.yearLevel),
  ];
  const [copied, setCopied] = useState("");
  const copyChanges = async () => {
    if (!myChanges.length) return;
    const done = await copyTable([...CHANGE_COLUMNS], changesRows(myChanges));
    setCopied(done ? `${myChanges.length} line${myChanges.length === 1 ? "" : "s"} copied` : "Could not copy");
    window.setTimeout(() => setCopied(""), 2000);
  };

  const [showingCrn, setShowingCrn] = useState<ActiveCrn | null>(null);
  /*
   * A CRN's register row, read in a term: the registrar reuses CRN numbers from term to
   * term, and a lookup by number opened LANG's 23304 as MATH-114. A group's CRN is read in
   * its set's term; a CRN with no term of its own in the record's semester, when the page
   * that opened it says which, and otherwise only when the number is in one term alone.
   */
  const inRegister = (crn: string, termId = semester) => registerRow(register.data ?? [], crn, (termId && links.data?.[termId]) || "");
  /*
   * One timeline from two records: what the server saw happen (moves, placements,
   * registrations, approvals — signed) and what the portal's own record did (from this
   * browser's pull history). Newest first, whichever record it came from.
   */
  const entries = [
    ...historyFor(history, row.studentId).map((entry) => ({ at: entry.at, key: `pull|${entry.pullId}`, pull: entry, line: null })),
    ...(serverHistory.data ?? []).map((line) => ({ at: Date.parse(line.at), key: `server|${line.id}`, pull: null, line })),
  ].sort((left, right) => right.at - left.at);
  const portal = Object.fromEntries(Object.entries(row.portal).filter(([, value]) => String(value ?? "").trim()));
  const rest = Object.keys(portal)
    .filter((key) => !NAMED.has(key))
    .sort();
  const noLink = links.data && Object.keys(links.data).length === 0;
  /*
   * Their week, as the registrar has booked it.
   *
   * Two lists again, drawn as one: every section their groups stand for, and every one
   * the registrar has registered them in. Where the two agree the box is solid. A group's
   * section they are not registered for is dashed — the class we expect them at and the
   * registrar does not — and a registration outside any group of theirs, a language or an
   * option, is drawn like any other, because it is where they will be on that afternoon
   * and it is exactly the class our groups cannot see a clash with.
   */
  const timetable: TimetableEntry[] = studentTimetable({
    placements,
    excused,
    links: links.data ?? {},
    registrations: theirRegistrations,
  });

  return (
    <Modal
      open={open}
      size="record"
      title={row.name || row.studentId}
      onClose={onClose}
      header={
        <dl className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-2 text-sm">
          {/*
            * Each pill says what it is. Unlabelled, the row was five chips of the same
            * shape whose meaning had to be inferred from the value — and a value that
            * could belong to more than one field made the reader guess. A dl, because
            * that is what a row of field-and-value is.
            */}
          <Field label="ID">
            <span className="font-mono text-[#667085]">{row.studentId}</span>
          </Field>
          <Field label="Portal">
            {row.status === "not_in_portal" ? <Pill tone="bad">Not in portal</Pill> : <Pill tone="good">In portal</Pill>}
          </Field>
          {/*
            * The cohort this record is about; and where it differs, their cohort in another
            * semester beside it, quieter — L1 in Semester 1, L2 in Semester 2.
            */}
          <Field label="Cohort">
            {cohort ? <Pill tone="accent">{cohort.name}</Pill> : <Pill tone="muted">No cohort</Pill>}
            {row.cohorts
              .filter((held) => held.id !== cohortId)
              .map((held) => (
                <span key={`${held.id}:${held.termId}`} title={`Their cohort in ${termName(held.termId)}`} className="ml-1">
                  <Pill tone="muted">{held.name}</Pill>
                </span>
              ))}
          </Field>
          {row.yearLevel ? (
            <Field label="Year">
              <Pill tone="muted">{row.yearLevel}</Pill>
            </Field>
          ) : null}
          {row.major ? (
            <Field label="Major">
              <Pill tone="muted">{row.major}</Pill>
            </Field>
          ) : null}
          {row.email ? (
            <Field label="E-mail">
              <a href={`mailto:${row.email}`} className="text-[#1f4e79] underline">
                {row.email}
              </a>
            </Field>
          ) : null}
          {/* The portal's number, as this browser last pulled it; a tap on a phone rings it. */}
          {(row.portal.MOBILE_NO ?? "").trim() ? (
            <Field label="Mobile">
              <a href={`tel:${row.portal.MOBILE_NO.replace(/[^\d+]/g, "")}`} className="tabular-nums text-[#1f4e79] underline">
                {row.portal.MOBILE_NO.trim()}
              </a>
            </Field>
          ) : null}
        </dl>
      }
    >
      {/* --------------------------------------------------------------- warnings */}
      {judged && (judged.own.length || judged.arrivals.length) ? (
        <ul className="mb-5 space-y-1.5" aria-label="Warnings">
          {judged.own.map((warning) => (
            <li key={warning.key} className="flex items-start gap-2 rounded-md border border-[#e8d9ac] bg-[#fdf9ee] px-3 py-2 text-sm text-[#8a6116]">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {describeWarning(warning)}
                {cohort ? <span className="text-[#b08a2e]"> — by the rules, in {cohort.name}</span> : null}
              </span>
            </li>
          ))}
          {judged.arrivals.map((arrival) => (
            <li key={arrival.cohort.id} className="flex items-start gap-2 rounded-md border border-[#bcd3ea] bg-[#eef5fb] px-3 py-2 text-sm text-[#1f4e79]">
              <ArrowRightCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Belongs to {arrival.cohort.name} by what it expects ({arrival.major}
                {arrival.moved
                  ? `, from ${arrival.moved.from} on ${new Date(arrival.moved.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
                  : ""}
                ), and is {arrival.nowIn ? `in ${arrival.nowIn}` : "in no cohort this semester"}.
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {/*
        * Two rows of two, then the history across the foot. The portal's facts and the
        * timetable set the rows' heights; what sits beside each takes that height and
        * scrolls inside, so the two columns end level rather than one running on. The two
        * columns are as wide as each other, as on every record (user, 23 Nov 2026).
        */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* ------------------------------------------------------------ the portal */}
        <Card title="From the portal" note="As this browser last saw it. Nothing here is on the server.">
          {Object.keys(portal).length === 0 ? (
            <Empty>No portal pull holds this student. Sync a portal filter on the Portal students page.</Empty>
          ) : (
            <div className="space-y-4">
              {GROUPS.map((group) => {
                const present = group.keys.filter((key) => portal[key] !== undefined);
                if (!present.length) return null;
                return (
                  <div key={group.title}>
                    <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#98a2b3]">{group.title}</h4>
                    <Facts entries={present.map((key) => [nameOf(key), String(portal[key])])} />
                  </div>
                );
              })}
              {rest.length ? (
                <Folded label={`${rest.length} more portal field${rest.length === 1 ? "" : "s"}`}>
                  <Facts entries={rest.map((key) => [nameOf(key), String(portal[key])])} />
                </Folded>
              ) : null}
            </div>
          )}
        </Card>


          {/* ------------------------------------------------- groups and their CRNs */}
          {/*
            * One card where there were two: "Groups" said where they sit and "CRNs" said what
            * the portal has, and every question a coordinator asks — is this student where
            * they should be, and does the registrar agree — needed both, read against each
            * other by eye. Now each set is a band, its CRNs under it with who teaches them and
            * the portal's word on each; what the portal has outside their groups comes last.
            */}
          <Card
            title="Groups and CRNs"
            fitted
            beside={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {cohort ? (
                  <button
                    type="button"
                    onClick={() => setPlacing(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2 py-1 text-xs font-semibold text-[#1f4e79] hover:bg-[#f2f7fb]"
                  >
                    <Wand2 size={13} aria-hidden="true" /> Place in every set…
                  </button>
                ) : null}
                {/*
                  * The registrar's worklist for this one student. The table's copy answers
                  * "what does this cohort owe the registrar"; somebody looking at one student
                  * is asking the same question about them.
                  */}
                <button
                  type="button"
                  onClick={() => void copyChanges()}
                  disabled={!myChanges.length}
                  title={
                    myChanges.length
                      ? `Copy the ${myChanges.length} line${myChanges.length === 1 ? "" : "s"} the registrar needs for this student`
                      : "Nothing to change for this student"
                  }
                  aria-label="Copy this student's registrations to change"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2 py-1 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:text-[#c8d0da]"
                >
                  <ClipboardList size={13} aria-hidden="true" />
                  {copied || (myChanges.length ? `Copy ${myChanges.length}` : "Nothing to copy")}
                </button>
              </div>
            }
          >
            {/*
              * The exemptions are waited for too. They decide whether a row reads "exempt"
              * or "not registered" in red, and arriving a moment late drew the red first.
              */}
            {catalogue.isLoading || assignments.isLoading || registrations.isLoading || exemptions.isLoading ? (
              <Empty>Reading…</Empty>
            ) : placements.length === 0 && outside.length === 0 ? (
              <Empty>{cohortId ? "In no group yet, and registered in nothing." : "In no cohort, so in no group, and registered in nothing."}</Empty>
            ) : (
              <>

                {/*
                  * A table from `sm` up; on a phone each CRN is a small stack — the CRN beside
                  * the course, the teacher under it, then its state and Exempt — since the
                  * five fixed columns were wider than the screen and ran into each other.
                  */}
                <table className="w-full table-fixed border-collapse text-sm max-sm:block" aria-label="CRNs">
                  <colgroup>
                    <col className="w-[4.5rem]" />
                    <col />
                    <col className="w-[27%]" />
                    <col className="w-[6.75rem]" />
                    <col className="w-[4.75rem]" />
                  </colgroup>
                  {placements.map(({ scope, group, major, crns }) => (
                    <tbody key={scope.id} aria-label={`${scope.code} ${group?.label ?? ""}`} className="max-sm:block">
                      <tr className="max-sm:block">
                        <th colSpan={5} scope="rowgroup" className="pb-1 pt-3 text-left font-normal first:pt-0 max-sm:block">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            {/* A fixed width, so the group names line up down the card. */}
                            <span className="inline-flex w-[5.25rem] shrink-0">
                              <span className="inline-flex items-center rounded-full bg-[#e8edf3] px-2.5 py-0.5 text-xs font-semibold text-[#1f4e79]">
                                {scope.code}
                              </span>
                            </span>
                            <span className="font-semibold text-[#171717]">
                              {group ? subRowLabel(group.label, major?.program ?? "", (group.majors ?? []).length) : "?"}
                            </span>
                            {/* The semester by name; a code this browser cannot name is no help. */}
                            {scope.termId && termName(scope.termId) !== scope.termId ? (
                              <span className="text-xs text-[#98a2b3]">{termName(scope.termId)}</span>
                            ) : null}
                            {/*
                              * A group of a linked set that does not go with their group in the
                              * set it is linked to: Philosophy 1 under TD 2. Said, not fixed — a
                              * few sit there on purpose, and moving them is a decision.
                              */}
                            {/*
                              * In the group and exempt from every course it carries: the group
                              * gives them nothing to attend, which is a placement to look at.
                              */}
                            {group && crns.some((cell) => cell.crn) && crns.every((cell) => excused.has(cell.courseId)) ? (
                              <span title={ALL_EXEMPT_REMEDY} className="inline-flex items-center gap-1 rounded-full bg-[#fdf9ee] px-2 py-0.5 text-xs font-semibold text-[#8a6116]">
                                <AlertTriangle size={11} aria-hidden="true" /> exempt from all of it
                              </span>
                            ) : null}
                            {group && misfitOf(scope, group) ? (
                              <span title={MISFIT_REMEDY} className="inline-flex items-center gap-1 rounded-full bg-[#fdf9ee] px-2 py-0.5 text-xs font-semibold text-[#8a6116]">
                                <AlertTriangle size={11} aria-hidden="true" /> {misfitOf(scope, group)}
                              </span>
                            ) : null}
                            {group ? (
                              moving === scope.id ? (
                                <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-2 text-xs">
                                  <span className="text-[#344054]">Move to</span>
                                  <span className="w-44">
                                    <SelectMenu
                                      label={`Move from ${scope.code} ${group.label} to`}
                                      value={target}
                                      placeholder="Choose a group"
                                      searchable={scope.groups.length > 12}
                                      disabled={move.isPending}
                                      onChange={setTarget}
                                      options={movesIn(scope, { groupId: group.id, majorId: major?.id ?? "" })}
                                    />
                                  </span>
                                  {target ? (
                                    <button
                                      type="button"
                                      disabled={move.isPending || (Boolean(movingTerm) && publication.isPending)}
                                      onClick={() => move.mutate({ scopeId: scope.id, target })}
                                      className={`rounded px-2 py-0.5 font-semibold text-white disabled:opacity-60 ${
                                        clashesWith(scope, target.split("|")[0]) ? "bg-[#a6292f]" : "bg-[#1f4e79]"
                                      }`}
                                    >
                                      {move.isPending ? "Moving…" : clashesWith(scope, target.split("|")[0]) ? "Move anyway" : "Move"}
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMoving("");
                                      setTarget("");
                                    }}
                                    className="font-semibold text-[#667085]"
                                  >
                                    Cancel
                                  </button>
                                  {move.error ? <span className="text-[#a6292f]">{(move.error as Error).message}</span> : null}
                                  {/*
                                    * The group chosen, said back before anything is written: what it
                                    * would meet at the same hour as, among the groups they keep.
                                    */}
                                  {target && movingTerm && publication.isPending ? (
                                    <span className="basis-full text-right text-[#98a2b3]">Checking the timetable for clashes…</span>
                                  ) : target && clashesWith(scope, target.split("|")[0]) ? (
                                    <span role="alert" className="basis-full text-right font-semibold text-[#a6292f]">
                                      <AlertTriangle size={11} className="mr-1 inline align-[-1px]" aria-hidden="true" />
                                      Would clash with {clashesWith(scope, target.split("|")[0])} — they meet at the same hour.
                                    </span>
                                  ) : target && publication.isError ? (
                                    <span className="basis-full text-right text-[#8a6116]">The timetable could not be read, so clashes were not checked.</span>
                                  ) : null}
                                </span>
                              ) : leaving === scope.id ? (
                                <span className="ml-auto inline-flex items-center gap-2 text-xs">
                                  <span className="text-[#a6292f]">Take them out of {scope.code} {group.label}?</span>
                                  <button
                                    type="button"
                                    disabled={takeOut.isPending}
                                    onClick={() => takeOut.mutate(scope.id)}
                                    className="rounded bg-[#a6292f] px-2 py-0.5 font-semibold text-white disabled:opacity-60"
                                  >
                                    {takeOut.isPending ? "Taking out…" : "Take out"}
                                  </button>
                                  <button type="button" onClick={() => setLeaving("")} className="font-semibold text-[#667085]">
                                    Keep
                                  </button>
                                </span>
                              ) : (
                                <span className="ml-auto inline-flex items-center">
                                  <button
                                    type="button"
                                    aria-label={`Change group in ${scope.code}`}
                                    title={`Move them from ${scope.code} ${group.label} to another group of ${scope.code}. Their other groups stay.`}
                                    onClick={() => {
                                      move.reset();
                                      setLeaving("");
                                      setTarget("");
                                      setMoving(scope.id);
                                    }}
                                    className="rounded p-1 text-[#c8d0da] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
                                  >
                                    <ArrowLeftRight size={14} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Take out of ${scope.code} ${group.label}`}
                                    title={`Take them out of ${scope.code} ${group.label}. Their other groups stay.`}
                                    onClick={() => {
                                      takeOut.reset();
                                      setMoving("");
                                      setLeaving(scope.id);
                                    }}
                                    className="rounded p-1 text-[#c8d0da] hover:bg-[#fdf3f3] hover:text-[#a6292f]"
                                  >
                                    <UserMinus size={14} aria-hidden="true" />
                                  </button>
                                </span>
                              )
                            ) : null}
                          </span>
                        </th>
                      </tr>
                      {crns.map((cell) => (
                        <CrnRow
                          // A course handed over mid-semester is two CRNs of one course.
                          key={`${cell.courseId}|${cell.crn}`}
                          crn={cell.crn}
                          courseCode={cell.courseCode}
                          courseName={cell.courseName}
                          teacher={cell.crn ? portalTeacher(cell.crn) : ""}
                          state={
                            excused.has(cell.courseId)
                              ? cell.crn && registered.has(cell.crn)
                                ? "exempt, registered"
                                : "exempt"
                              : !cell.crn
                                ? "no crn"
                                : registered.has(cell.crn)
                                  ? "registered"
                                  : "not registered"
                          }
                          onOpen={cell.crn && inRegister(cell.crn, scope.termId) ? () => setShowingCrn(inRegister(cell.crn, scope.termId)) : undefined}
                          exempting={exempt.isPending}
                          scopeCode={scope.code}
                          // How many of their sets carry this course: one, and there is no part to choose.
                          parts={courseIdsOf(cell.courseCode).length}
                          whole={courseIdsOf(cell.courseCode).every((id) => excused.has(id))}
                          reason={reasonOf(cell.courseId)}
                          reasons={(reasons.data ?? []).map((entry) => entry.label)}
                          onExempt={(on, choice) =>
                            exempt.mutate({ courseCode: cell.courseCode, courseId: cell.courseId, on, whole: choice?.whole, reason: choice?.reason })
                          }
                        />
                      ))}
                      {(inOtherGroup.get(scope.id) ?? []).map(({ line, group: theirs }) => (
                        <CrnRow
                          key={`other|${line.crn}`}
                          crn={line.crn}
                          courseCode={line.courseCode}
                          courseName={line.title}
                          teacher={portalTeacher(line.crn)}
                          state="outside"
                          onOpen={inRegister(line.crn) ? () => setShowingCrn(inRegister(line.crn)) : undefined}
                          outside={
                            <span
                              className="text-xs text-[#a6292f]"
                              title={`The portal has them in ${scope.code} ${theirs}'s section; the planning has them in ${scope.code} ${group?.label ?? ""}. The registrar moves them.`}
                            >
                              registered in {scope.code} {theirs}
                            </span>
                          }
                        />
                      ))}
                    </tbody>
                  ))}
                  {/*
                    * What the portal has them in that no group of theirs gives them. An
                    * elective — sport, a language another department runs — is named as what
                    * it is, since "no group of theirs" is true and reads as an accusation.
                    */}
                  {outside.length || approvedAlone.length ? (
                    <tbody aria-label="Outside their groups" className="max-sm:block">
                      <tr className="max-sm:block">
                        <th colSpan={5} scope="rowgroup" className="pb-1 pt-4 text-left text-xs font-semibold text-[#344054] max-sm:block">
                          Outside their groups
                        </th>
                      </tr>
                      {outside.map((line) => {
                        const elective = electiveOf.get(line.crn);
                        return (
                          <CrnRow
                            key={line.crn}
                            crn={line.crn}
                            courseCode={line.courseCode}
                            courseName={line.title}
                            teacher={portalTeacher(line.crn)}
                            state="outside"
                            onOpen={inRegister(line.crn) ? () => setShowingCrn(inRegister(line.crn)) : undefined}
                            outside={
                              elective ? (
                                <span className="inline-flex flex-wrap items-center gap-1">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#e9e3f8] px-2 py-0.5 text-xs font-semibold text-[#4b3b8f]">
                                    <GraduationCap size={11} aria-hidden="true" /> Elective
                                  </span>
                                  {elective.status === "allowed" ? (
                                    <span className="text-xs text-[#667085]">on the list</span>
                                  ) : elective.status === "approved" ? (
                                    approvalOf(line.courseCode) ? (
                                      approvedSaid(approvalOf(line.courseCode)!, true)
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-xs text-[#2f6b3d]">
                                        <ShieldCheck size={11} aria-hidden="true" /> approved
                                      </span>
                                    )
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={approve.isPending}
                                      title={`Record that ${elective.courseCode} is approved for this student`}
                                      onClick={() =>
                                        approve.mutate({ termCode: elective.termCode, courseCode: elective.courseCode, on: true })
                                      }
                                      className="rounded border border-[#cfc4ea] bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#4b3b8f] hover:bg-[#f6f3fd]"
                                    >
                                      Approve
                                    </button>
                                  )}
                                </span>
                              ) : (
                                <span className="text-xs text-[#a6292f]">no group of theirs</span>
                              )
                            }
                          />
                        );
                      })}
                      {approvedAlone.map((approval) => (
                        <CrnRow
                          key={`approved|${approval.termCode}|${approval.courseCode}`}
                          crn=""
                          courseCode={approval.courseCode}
                          teacher=""
                          state="outside"
                          outside={approvedSaid(approval, false)}
                        />
                      ))}
                    </tbody>
                  ) : null}
                </table>
              </>
            )}
            {registrations.error ? <p className="mt-2 text-sm text-[#a6292f]">{(registrations.error as Error).message}</p> : null}
            {takeOut.error ? (
              <p role="alert" className="mt-2 text-xs text-[#a6292f]">
                {(takeOut.error as Error).message}
              </p>
            ) : null}
            {exempt.error ? <p className="mt-2 text-xs text-[#a6292f]">{(exempt.error as Error).message}</p> : null}
            {/*
              * The check's own verdicts, in its own words. The table above says which CRNs
              * are on one side only; the check says what that comes to for a course — a
              * doubled group, a collision — which no one row of the table can.
              */}
            {/*
              * Only what the rows above cannot say. "Not registered", "registered elsewhere",
              * an extra section and an exemption the registrar has not acted on are all on
              * the rows already; a clash of hours, and two groups of one set at once, are not.
              */}
            {unseen.length ? (
              <ul className="mt-3 space-y-1" aria-label="What the check says">
                {unseen.map((warning) => (
                  <li
                    key={`${warning.termCode}|${warning.courseCode}|${warning.kind}|${warning.scopeCode ?? ""}`}
                    title={remedyFor({ kind: "registration", verdict: warning.kind, expected: warning.expected.join(" and ") } as Warning)}
                    className="flex items-start gap-1.5 rounded-md border border-[#e8d9ac] bg-[#fdf9ee] px-2.5 py-1.5 text-xs text-[#8a6116]"
                  >
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="flex-1">{describeMismatch(warning)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {approve.error ? <p className="mt-2 text-xs text-[#a6292f]">{(approve.error as Error).message}</p> : null}
            {!mismatches.length && cohortId && check.data && theirRegistrations.length ? (
              seenByTheCheck ? (
                <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-[#2f6b3d]">
                  <Check size={14} aria-hidden="true" /> Registrations agree with the groups.
                </p>
              ) : (
                <p className="mt-3 inline-flex items-start gap-1.5 text-xs text-[#98a2b3]">
                  <EyeOff size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                  No registrations pull has returned this student for their semester, so nothing above has been
                  compared against their groups. Sync a Registrations filter that covers them.
                </p>
              )
            ) : null}
            {noLink && cohortId ? (
              <p className="mt-3 text-xs text-[#98a2b3]">
                No semester is linked to a portal term yet, so nothing is compared. Set the portal term on the Semesters page.
              </p>
            ) : null}
            {cohort ? (
              <PlaceInBlock
                open={placing}
                cohort={cohort}
                studentIds={[row.studentId]}
                opens="proposed"
                semester={semester}
                onClose={() => setPlacing(false)}
                onPlaced={() => {
                  setPlacing(false);
                  // The same list the roster uses after a placement. Invalidating only the
                  // groups and the catalogue left the row behind this record — its Groups
                  // column and its registration warnings — reading as before until reload.
                  afterPlacement(client);
                }}
              />
            ) : null}
          </Card>

          {/* ---------------------------------------------------------- timetable */}
        <Card title="Timetable">
          <SectionTimetable
            entries={timetable}
            compact
            title={`${row.name || row.studentId} — timetable`}
            openable={(crn) => Boolean(inRegister(crn))}
            onOpenCrn={(crn) => setShowingCrn(inRegister(crn))}
            emptyMessage="In no group and registered in nothing, so there is no week to show."
          />
        </Card>

          {/* ----------------------------------------------------------- comments */}
          <Card title="Comments" fitted note="On the server: every coordinator who opens this student reads the same thread.">
            <CommentThread studentId={row.studentId} label={row.name || row.studentId} />
          </Card>
      </div>

      {/* ---------------------------------------------------------------- history */}
      <Card
        className="mt-5"
        title="History"
        note="Every cohort move, placement, registration change and approval, signed, from the server; and what changed in the portal's record, from this browser's pulls."
      >
        {entries.length === 0 ? (
          <Empty>{serverHistory.isLoading ? "Reading…" : "No changes recorded."}</Empty>
        ) : (
          <ol className="space-y-2" aria-label="History">
            {entries.map((entry) => (
              <li key={entry.key} className="grid grid-cols-[6.5rem_1fr] gap-x-3 text-sm">
                <span className="tabular-nums text-[#98a2b3]">{new Date(entry.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>
                {entry.line ? (
                  <span className={entry.line.kind === "dropped" || entry.line.kind === "removed" ? "text-[#a6292f]" : "text-[#344054]"}>
                    {describeHistory(entry.line, (id) => (terms.data ?? []).find((term) => term.id === id)?.name ?? "")}
                    {entry.line.authorName || entry.line.author ? (
                      <span className="text-[#98a2b3]"> · by {entry.line.authorName || entry.line.author}</span>
                    ) : (
                      <span className="text-[#98a2b3]"> · the portal&apos;s pull</span>
                    )}
                  </span>
                ) : entry.pull?.kind === "arrived" ? (
                  <span className="text-[#2f6b3d]">First seen in a pull</span>
                ) : entry.pull?.kind === "departed" ? (
                  <span className="text-[#a6292f]">No longer returned by the portal</span>
                ) : (
                  <span className="flex flex-wrap gap-1.5">
                    {(entry.pull?.changes ?? []).map((change) => (
                      <span key={change.field} className="inline-flex items-center gap-1 rounded-full bg-[#fff6e5] px-2 py-0.5 text-xs text-[#8a6d00]">
                        <span className="font-semibold">{labelOf(change.field)}:</span> {change.from || "—"} → {change.to || "—"}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>
      {showingCrn ? (
        <CrnRecord
          open
          row={showingCrn}
          siblings={(register.data ?? []).filter((entry) => entry.courseCode === showingCrn.courseCode && entry.termCode === showingCrn.termCode)}
          onClose={() => setShowingCrn(null)}
          onSaved={() => void client.invalidateQueries({ queryKey: ["active-crns"] })}
        />
      ) : null}

    </Modal>
  );
}

function Card({
  title,
  note,
  className = "",
  beside,
  fitted = false,
  children,
}: {
  title: string;
  note?: string;
  className?: string;
  /** A control belonging to this card, at its top right beside the heading. */
  beside?: ReactNode;
  /**
   * Takes the height of the card beside it and scrolls inside, rather than setting the
   * row's height itself — so its bottom lines up with its neighbour's. On a narrow screen,
   * where nothing is beside it, it simply runs its full length in the record.
   */
  fitted?: boolean;
  children: ReactNode;
}) {
  const card = (
    <section
      className={`rounded-lg border border-[#e4e8ef] bg-white px-4 py-3 ${
        fitted ? "lg:absolute lg:inset-0 lg:flex lg:flex-col" : ""
      } ${className}`}
    >
      {/*
        * What the card is and where it lives sits on an ⓘ by its title rather than a line
        * under it: a record is opened many times a day, and the sentence is read once.
        */}
      <div className="mb-2 flex shrink-0 items-start gap-3">
        <div className="flex flex-1 items-center gap-1.5">
          <h3 className="text-sm font-semibold text-[#171717]">{title}</h3>
          {note ? <InfoTip label={`About ${title.charAt(0).toLowerCase()}${title.slice(1)}`}>{note}</InfoTip> : null}
        </div>
        {beside ? <div className="shrink-0">{beside}</div> : null}
      </div>
      {/*
        * Scrolls inside only where it sits beside a neighbour, and hands the scroll on to the
        * record at either end rather than holding it. On a narrow screen it is not a box of
        * its own at all: a scroll inside a scroll traps the thumb, so it is just the page.
        */}
      {fitted ? <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">{children}</div> : children}
    </section>
  );
  // In the flow it would set the row's height; out of it, the neighbour does.
  return fitted ? <div className="relative lg:min-h-[18rem]">{card}</div> : card;
}

function Facts({ entries }: { entries: [string, string][] }) {
  /*
   * One line per label. A field's code and its description share a name — "Student
   * status", "AS" and "Active" — and drawn as two lines they said the same thing twice
   * (and gave React two rows with one key). Their values are joined on the one line.
   */
  const merged = new Map<string, string[]>();
  for (const [label, value] of entries) {
    const held = merged.get(label) ?? [];
    if (!held.includes(value)) held.push(value);
    merged.set(label, held);
  }
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 text-sm">
      {[...merged.entries()].map(([label, values]) => (
        <div key={label} className="contents">
          <dt className="text-[#667085]">{label}</dt>
          <dd className="break-words text-[#171717]">{values.join(" · ")}</dd>
        </div>
      ))}
    </dl>
  );
}

function Folded({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1f4e79]"
      >
        <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        {open ? "Hide" : "Show"} {label}
      </button>
      {open ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-[#667085]">{children}</p>;
}

/** A labelled value in the record's header — the label in small print above it. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[10px] font-semibold uppercase leading-none tracking-[0.08em] text-[#98a2b3]">{label}</dt>
      <dd className="leading-none">{children}</dd>
    </div>
  );
}

function Pill({ tone, children }: { tone: "good" | "bad" | "muted" | "accent"; children: ReactNode }) {
  const look =
    tone === "good"
      ? "bg-[#eaf4ec] text-[#2f6b3d]"
      : tone === "bad"
        ? "bg-[#fdf3f3] text-[#a6292f]"
        : tone === "accent"
          ? "bg-[#e8edf3] text-[#1f4e79]"
          : "bg-[#eef1f5] text-[#344054]";
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${look}`}>{children}</span>;
}

/**
 * One CRN of the student's: the section, its course, who teaches it, and what the portal says.
 *
 * Who teaches it is the portal's word, the one students and the registrar go by.
 *
 * Exempting is on the row because the row is where the question arises — "they are not
 * registered in PHYS-125 TD" — and it is a word on a button rather than a bare "exempt?",
 * which read as a status. It is shown when the row is pointed at, and always on a touch
 * screen, where nothing is pointed at; an exempt row says so and offers the way back.
 */
/** What makes each of the record's warnings go away, for whoever hovers it. */
const MISFIT_REMEDY = "Goes away when you move them to a group that goes with their group in the linked set, or add that pairing on Group schema.";
const ALL_EXEMPT_REMEDY = "Goes away when you take them out of the group, or undo one of the exemptions below.";
const STILL_REGISTERED_REMEDY = "Goes away when the registrar drops them from it, or when you undo the exemption.";

function CrnRow({
  crn,
  courseCode,
  courseName,
  teacher,
  state,
  onOpen,
  exempting = false,
  onExempt,
  outside,
  scopeCode = "",
  parts = 1,
  whole = true,
  reason = "",
  reasons = [],
}: {
  crn: string;
  courseCode: string;
  courseName?: string;
  /** Who teaches it, as the portal has it. */
  teacher: string;
  state: "registered" | "not registered" | "exempt" | "exempt, registered" | "no crn" | "outside";
  onOpen?: () => void;
  exempting?: boolean;
  /** Exempt them — from the whole course, or from this set's part of it — or undo it. */
  onExempt?: (on: boolean, choice?: { whole: boolean; reason: string }) => void;
  /** For a row outside their groups: what to say in the portal column instead. */
  outside?: ReactNode;
  /** The set this row is in, for "only MTP". */
  scopeCode?: string;
  /** How many of their sets carry this course; with one there is no part to choose. */
  parts?: number;
  /** Exempt from every part of the course, rather than from this set's alone. */
  whole?: boolean;
  /** Why, where a reason was given. */
  reason?: string;
  /** The reasons Settings keeps, to choose from. */
  reasons?: string[];
}) {
  const off = state === "exempt" || state === "exempt, registered";
  /*
   * Exempt, and the registrar has them in it all the same. One of the two is the mistake
   * and it is not ours to guess which — but it is not the quiet "exempt" of a course they
   * are rightly out of, so it says so in the colour of something to act on.
   */
  const stillRegistered = state === "exempt, registered";
  const [choosing, setChoosing] = useState(false);
  const [onlyThis, setOnlyThis] = useState(false);
  // What the pill says: exempt, from which part, and why.
  const said = ["exempt", !whole && parts > 1 ? `${scopeCode} only` : "", reason].filter(Boolean).join(" · ");
  return (
    <tr
      className={`group border-t border-[#f2f4f7] align-top max-sm:grid max-sm:grid-cols-[3.75rem_minmax(0,1fr)] max-sm:gap-x-2 max-sm:py-1.5 ${
        off ? "text-[#98a2b3]" : ""
      }`}
    >
      {/* A little in from the set's band, so each group's CRNs read as its own. */}
      <td className="py-1.5 pl-3 pr-2 tabular-nums max-sm:row-span-3 max-sm:py-0 max-sm:pl-1 max-sm:pr-0">
        {crn && onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            title={`Open CRN ${crn}`}
            className={`text-[#1f4e79] underline-offset-2 hover:underline ${off ? "line-through opacity-60" : ""}`}
          >
            {crn}
          </button>
        ) : (
          <span className={off ? "line-through" : "text-[#344054]"}>{crn || "—"}</span>
        )}
      </td>
      <td className="min-w-0 py-1.5 pr-2 max-sm:py-0">
        <span className={`whitespace-nowrap ${off ? "" : "font-medium text-[#344054]"}`}>{courseCode}</span>
        {courseName ? <span className="block truncate text-xs text-[#98a2b3]" title={courseName}>{courseName}</span> : null}
      </td>
      <td className="py-1.5 pr-2 text-xs max-sm:col-start-2 max-sm:py-0">
        <span className={off ? "" : "text-[#344054]"}>{teacher || "—"}</span>
      </td>
      {/*
        * The state and what can be done about it, in one cell. The pill and a button in
        * cells of their own ran into each other once the pill said more than one word.
        */}
      <td className="py-1.5 pr-1 text-xs max-sm:col-start-2 max-sm:py-0 max-sm:pt-1" colSpan={2}>
        {/* One line: the pill may wrap its own words, the undo stays beside it. */}
        <span className="flex items-center justify-between gap-1">
          {outside ??
            (state === "registered" ? (
              <span className="inline-flex items-center gap-1 text-[#2f6b3d]">
                <Check size={13} aria-hidden="true" /> registered
              </span>
            ) : off ? (
              <span
                className={`inline-flex min-w-0 items-center gap-1 rounded-2xl px-2 py-0.5 font-semibold ${
                  stillRegistered ? "bg-[#fdf3e1] text-[#8a6116]" : "bg-[#f2f4f7] text-[#667085]"
                }`}
                title={
                  stillRegistered
                    ? `Recorded as not taking ${whole ? courseCode : `${scopeCode}'s ${courseCode}`}, and the portal still has them in ${crn}. ${STILL_REGISTERED_REMEDY}`
                    : `They do not take ${whole ? courseCode : `${scopeCode}'s ${courseCode}`}, so the portal is right not to have them in it.`
                }
              >
                <MinusCircle size={12} className="shrink-0" aria-hidden="true" />
                {said}
                {stillRegistered ? " · still registered" : ""}
              </span>
            ) : state === "no crn" ? (
              <span className="text-[#98a2b3]">no CRN yet</span>
            ) : (
              <span className="text-[#a6292f]">not registered</span>
            ))}
          {onExempt ? (
            off ? (
              <button
                type="button"
                disabled={exempting}
                onClick={() => onExempt(false)}
                aria-label={`Undo the exemption from ${courseCode}`}
                title={whole ? `Put them back in ${courseCode}` : `Put them back in ${scopeCode}'s ${courseCode}`}
                className="shrink-0 rounded p-1 text-[#1f4e79] hover:bg-[#f2f7fb] disabled:opacity-50"
              >
                <Undo2 size={13} aria-hidden="true" />
              </button>
            ) : (
              <Popover.Root
                open={choosing}
                onOpenChange={(open) => {
                  setChoosing(open);
                  if (open) setOnlyThis(false);
                }}
              >
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    disabled={exempting}
                    aria-label={`Exempt from ${courseCode}`}
                    title={`Not taking ${courseCode}, or one part of it`}
                    className={`inline-flex shrink-0 items-center gap-1 rounded border border-[#d9dee7] bg-white px-1.5 py-0.5 text-xs font-semibold text-[#667085] hover:border-[#b7bec8] hover:text-[#344054] focus:opacity-100 disabled:opacity-50 ${
                      choosing ? "opacity-100" : "sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                    }`}
                  >
                    <MinusCircle size={12} aria-hidden="true" /> Exempt
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    side="bottom"
                    align="end"
                    sideOffset={4}
                    collisionPadding={12}
                    className="z-[120] w-64 rounded-lg border border-[#d9dee7] bg-white p-3 text-sm shadow-lg"
                    aria-label={`Exempt from ${courseCode}`}
                  >
                    <p className="font-semibold text-[#171717]">Not taking {courseCode}</p>
                    {/* A part to choose only where the course is in more than one set of theirs. */}
                    {parts > 1 ? (
                      <span role="group" aria-label="Which part" className="mt-2 flex overflow-hidden rounded-md border border-[#d3d9e2] text-xs font-semibold">
                        {[
                          { value: false, label: "The whole course" },
                          { value: true, label: `Only ${scopeCode}` },
                        ].map((option) => (
                          <button
                            key={option.label}
                            type="button"
                            aria-pressed={onlyThis === option.value}
                            onClick={() => setOnlyThis(option.value)}
                            className={`flex-1 border-l border-[#d3d9e2] px-2 py-1 first:border-l-0 ${
                              onlyThis === option.value ? "bg-[#1f4e79] text-white" : "bg-white text-[#344054] hover:bg-[#f8fafc]"
                            }`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </span>
                    ) : null}
                    <p className="mt-2 text-xs font-semibold text-[#667085]">Because</p>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {[...reasons, ""].map((option) => (
                        <button
                          key={option || "none"}
                          type="button"
                          onClick={() => {
                            setChoosing(false);
                            onExempt(true, { whole: !onlyThis, reason: option });
                          }}
                          className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                            option
                              ? "border-[#c9d6e6] bg-[#f5f8fb] text-[#1f4e79] hover:bg-[#eaf1f8]"
                              : "border-[#d9dee7] bg-white text-[#667085] hover:bg-[#f8fafc]"
                          }`}
                        >
                          {option || "No reason"}
                        </button>
                      ))}
                    </span>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )
          ) : null}
        </span>
      </td>
    </tr>
  );
}
