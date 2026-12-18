"""A semester plan's versions: the plan and its Groups & CRNs, kept together at one moment.

Christian asked for them on 18 Dec 2026: "Plan + groups & CRNs, and let them be linked". A version
holds, in one JSON value, the semester's plan (settings, classes to place, placed classes, single
weeks moved) and its Groups & CRNs (sets, courses, groups, sub-rows, CRN cells) as they were at
that moment, with the few counts and teacher names the calendar and the brief read beside them.
Viewing one draws the calendar as it was; nothing is ever put back from one.

    plan_versions   one row a version: named by whoever saved it ("Sent to the TT team, 18 Dec"),
                    or kept automatically, with why. Automatic ones go after 30 days; named ones
                    stay until somebody deletes them. They go with their semester.

Two kinds are kept automatically, with no scheduler:

  * the day's: before the first change of the day (Abu Dhabi time) to the semester's plan or to its
    Groups & CRNs, the state it was in. A trigger on each of those tables keeps it, whatever page
    or route the change comes from, so a way of writing them added later is covered too. Copy prod
    loads with triggers off, so a copy keeps none of its own.
  * before a big change: a set, group or course deleted, a class taken off the plan, placed classes
    deleted, the semester's settings saved. The app keeps those itself, knowing who and what.

`plan_version_state` says what a version holds, and both kinds and the named ones use it, so there
is one place to say it. A failure to keep a version never stops the change it comes before.

Revision ID: 0110
Revises: 0109
"""

from __future__ import annotations

from alembic import op

revision = "0110"
down_revision = "0109"
branch_labels = None
depends_on = None

#: The tables whose changes keep the day's version, and how each finds its semester.
WATCHED = (
    "plan_terms",
    "plan_series",
    "plan_series_moves",
    "cohort_scopes",
    "scope_courses",
    "scope_groups",
    "group_majors",
    "group_crns",
)

STATE = r"""
CREATE OR REPLACE FUNCTION plan_version_state(plan_term text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
WITH scopes AS (
    SELECT s.*, c.name AS cohort_name, c.major_codes AS cohort_majors
    FROM cohort_scopes s JOIN student_cohorts c ON c.id = s.cohort_id
    WHERE s.term_id = 'plan:' || plan_term
), sets AS (
    SELECT id FROM scopes
), groups AS (
    SELECT g.* FROM scope_groups g WHERE g.scope_id IN (SELECT id FROM sets)
), placed AS (
    -- Who sits in each group and sub-row, counted as Groups & CRNs counts them: a cohort's own
    -- students in its own sets, everybody in a set open to all. Numbers only, never who.
    SELECT a.group_id, a.major_id
    FROM group_assignments a
    JOIN scope_groups g ON g.id = a.group_id
    JOIN cohort_scopes s ON s.id = g.scope_id
    WHERE s.term_id = 'plan:' || plan_term AND (s.open_to_all OR a.cohort_id = s.cohort_id)
)
SELECT jsonb_build_object(
    'term', (SELECT to_jsonb(t) FROM plan_terms t WHERE t.term_code = plan_term),
    'sections', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.position, x.course_code, x.title, x.id)
                          FROM plan_sections x WHERE x.term_code = plan_term), '[]'::jsonb),
    'series', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at, x.id)
                        FROM plan_series x WHERE x.term_code = plan_term), '[]'::jsonb),
    'moves', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.series_id, m.week)
                       FROM plan_series_moves m JOIN plan_series r ON r.id = m.series_id
                       WHERE r.term_code = plan_term), '[]'::jsonb),
    'scopes', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.open_to_all, s.cohort_name, s.position, s.code)
                        FROM scopes s), '[]'::jsonb),
    'cohorts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'term', c.term)
                                          ORDER BY c.name)
                         FROM student_cohorts c WHERE c.id IN (SELECT cohort_id FROM scopes)), '[]'::jsonb),
    'courses', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.position, x.code, x.id)
                         FROM scope_courses x WHERE x.scope_id IN (SELECT id FROM sets)), '[]'::jsonb),
    'groups', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.position, g.label, g.id) FROM groups g),
                       '[]'::jsonb),
    'majors', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.position, m.program, m.id)
                        FROM group_majors m WHERE m.group_id IN (SELECT id FROM groups)), '[]'::jsonb),
    -- Each cell with the first day the registrar teaches its CRN, as the cards read it.
    'cells', coalesce((SELECT jsonb_agg(to_jsonb(gc) || jsonb_build_object('starts_on',
                                  (SELECT min(fm.meets_on) FROM term_links tl
                                   JOIN facility_meetings fm ON fm.term_code = tl.portal_term_code AND fm.crn = gc.crn
                                   WHERE tl.term_id = 'plan:' || plan_term))
                              ORDER BY gc.group_id, gc.course_id, gc.major_id, gc.part)
                       FROM group_crns gc WHERE gc.group_id IN (SELECT id FROM groups)), '[]'::jsonb),
    -- The name each Active teacher goes by: a class names its teacher by their record.
    'teachers', coalesce((SELECT jsonb_object_agg(a.id, coalesce(nullif(p.full_name, ''), nullif(a.full_name, ''), ''))
                          FROM active_teachers a LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id),
                         '{}'::jsonb),
    'placed', coalesce((SELECT jsonb_object_agg(group_id, n)
                        FROM (SELECT group_id, count(*) AS n FROM placed GROUP BY group_id) x), '{}'::jsonb),
    'placedBySubRow', coalesce((SELECT jsonb_object_agg(major_id, n)
                                FROM (SELECT major_id, count(*) AS n FROM placed WHERE major_id <> ''
                                      GROUP BY major_id) x), '{}'::jsonb),
    'exempt', coalesce((SELECT jsonb_object_agg(k, n) FROM (
                           SELECT a.group_id || '|' || e.course_id AS k, count(*) AS n
                           FROM course_exemptions e
                           JOIN scope_courses sc ON sc.id = e.course_id
                           JOIN group_assignments a ON a.scope_id = sc.scope_id AND a.student_id = e.student_id
                           WHERE sc.scope_id IN (SELECT id FROM sets)
                           GROUP BY a.group_id, e.course_id) x), '{}'::jsonb)
)
$$;
"""

KEEP = r"""
CREATE OR REPLACE FUNCTION plan_version_keep(plan_term text, version_kind text, version_name text, version_why text,
                                             version_by text, version_day text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
    held jsonb;
    digest text;
    latest text;
    made text;
BEGIN
    -- Automatic ones go after 30 days, whenever a version is kept.
    DELETE FROM plan_versions
    WHERE term_code = plan_term AND kind = 'automatic' AND created_at < now() - interval '30 days';
    held := plan_version_state(plan_term);
    IF held -> 'term' IS NULL OR held -> 'term' = 'null'::jsonb THEN
        RETURN NULL;
    END IF;
    -- A semester with nothing placed and no sets has nothing to keep.
    IF version_kind = 'automatic' AND jsonb_array_length(held -> 'series') = 0
       AND jsonb_array_length(held -> 'scopes') = 0 THEN
        RETURN NULL;
    END IF;
    digest := md5(held::text);
    -- Before a big change: not again when nothing has changed since the last version. Unless it is
    -- the day's first change, when it stands for the day's version too and says what the change was.
    IF version_kind = 'automatic' AND version_day = '' AND EXISTS (
        SELECT 1 FROM plan_versions WHERE term_code = plan_term AND kind = 'automatic'
        AND created_at >= ((now() AT TIME ZONE 'Asia/Dubai')::date)::timestamp AT TIME ZONE 'Asia/Dubai'
    ) THEN
        SELECT v.digest INTO latest FROM plan_versions v WHERE v.term_code = plan_term
        ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
        IF latest = digest THEN
            RETURN NULL;
        END IF;
    END IF;
    INSERT INTO plan_versions (id, term_code, kind, name, why, day, created_by, digest, state)
    VALUES (gen_random_uuid()::text, plan_term, version_kind, version_name, version_why, version_day, version_by,
            digest, held)
    ON CONFLICT (term_code, day) WHERE day <> '' DO NOTHING
    RETURNING id INTO made;
    RETURN made;
END
$$;
"""

DAY = r"""
CREATE OR REPLACE FUNCTION plan_version_day(plan_term text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    today text := to_char(now() AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD');
    flag text := 'plan_versions.day_' || plan_term;
BEGIN
    -- Asked once a transaction: a change of a hundred rows is one question.
    IF current_setting(flag, true) = today THEN
        RETURN;
    END IF;
    PERFORM set_config(flag, today, true);
    IF NOT EXISTS (SELECT 1 FROM plan_terms WHERE term_code = plan_term) THEN
        RETURN;
    END IF;
    -- Kept already today, as the day's or before a big change: the day's first change is behind us.
    IF EXISTS (SELECT 1 FROM plan_versions WHERE term_code = plan_term AND kind = 'automatic'
               AND created_at >= (today::date)::timestamp AT TIME ZONE 'Asia/Dubai') THEN
        RETURN;
    END IF;
    BEGIN
        PERFORM plan_version_keep(plan_term, 'automatic', '', '', '', today);
    EXCEPTION WHEN OTHERS THEN
        -- Never in the way of the change itself.
        RAISE WARNING 'The day''s version of plan % was not kept: %', plan_term, SQLERRM;
    END;
END
$$;
"""

TRIGGER = r"""
CREATE OR REPLACE FUNCTION plan_version_before_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    one jsonb;
    semester text;
BEGIN
    FOREACH one IN ARRAY ARRAY[
        CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END,
        CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END
    ] LOOP
        CONTINUE WHEN one IS NULL;
        semester := CASE TG_TABLE_NAME
            WHEN 'plan_terms' THEN 'plan:' || (one ->> 'term_code')
            WHEN 'plan_series' THEN 'plan:' || (one ->> 'term_code')
            WHEN 'plan_series_moves' THEN
                (SELECT 'plan:' || r.term_code FROM plan_series r WHERE r.id = one ->> 'series_id')
            WHEN 'cohort_scopes' THEN one ->> 'term_id'
            WHEN 'scope_courses' THEN (SELECT s.term_id FROM cohort_scopes s WHERE s.id = one ->> 'scope_id')
            WHEN 'scope_groups' THEN (SELECT s.term_id FROM cohort_scopes s WHERE s.id = one ->> 'scope_id')
            ELSE (SELECT s.term_id FROM scope_groups g JOIN cohort_scopes s ON s.id = g.scope_id
                  WHERE g.id = one ->> 'group_id')
        END;
        IF semester LIKE 'plan:%' THEN
            PERFORM plan_version_day(substr(semester, 6));
        END IF;
    END LOOP;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Plan versions: %', SQLERRM;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
"""


def upgrade() -> None:
    op.execute("""
        CREATE TABLE plan_versions (
            id text PRIMARY KEY,
            term_code text NOT NULL REFERENCES plan_terms(term_code) ON DELETE CASCADE,
            kind text NOT NULL CHECK (kind IN ('named', 'automatic')),
            name text NOT NULL DEFAULT '',
            why text NOT NULL DEFAULT '',
            day text NOT NULL DEFAULT '',
            created_at timestamptz NOT NULL DEFAULT now(),
            created_by text NOT NULL DEFAULT '',
            digest text NOT NULL DEFAULT '',
            placed integer,
            state jsonb NOT NULL
        )
    """)
    op.execute("CREATE INDEX plan_versions_term ON plan_versions (term_code, created_at DESC)")
    # One day's version a semester a day, however many people start the day at once.
    op.execute("CREATE UNIQUE INDEX plan_versions_one_a_day ON plan_versions (term_code, day) WHERE day <> ''")
    op.execute(STATE)
    op.execute(KEEP)
    op.execute(DAY)
    op.execute(TRIGGER)
    for table in WATCHED:
        # The plan's settings row is only ever written once it exists: no version of a plan being made.
        events = "UPDATE" if table == "plan_terms" else "INSERT OR UPDATE OR DELETE"
        op.execute(
            f"CREATE TRIGGER plan_version_before_change BEFORE {events} ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION plan_version_before_change()"
        )


def downgrade() -> None:
    for table in WATCHED:
        op.execute(f"DROP TRIGGER IF EXISTS plan_version_before_change ON {table}")
    op.execute("DROP FUNCTION IF EXISTS plan_version_before_change()")
    op.execute("DROP FUNCTION IF EXISTS plan_version_day(text)")
    op.execute("DROP FUNCTION IF EXISTS plan_version_keep(text, text, text, text, text, text)")
    op.execute("DROP FUNCTION IF EXISTS plan_version_state(text)")
    op.execute("DROP TABLE IF EXISTS plan_versions")
