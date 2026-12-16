"""Who teaches a section: one rule, everywhere (16 Dec 2026).

A section part stores two teacher fields: the name a workbook load or the portal wrote on it
(`group_crns.teacher`) and the teacher chosen in Groups & CRNs (`group_crns.teacher_id`).
They disagreed on live — chosen Louis Malterre, written Ahmed Menaa; chosen Sudarshan Shinde,
written Grace Younes — and the Semester plan showed the written name while Groups & CRNs
showed the chosen teacher. The rule, read and written alike:

* the chosen teacher wins; a written name counts only while nobody is chosen;
* choosing a teacher takes the written name away, and a name written on a section whose
  teacher is chosen is not kept;
* "TBD", "TBA", "?" and the like say nobody: never a teacher, never kept.
"""

from __future__ import annotations

#: What people write in a teacher column when there is no teacher yet.
PLACEHOLDERS = frozenset(
    {"tbd", "tba", "tbc", "n/a", "na", "n a", "none", "unknown", "vacant", "staff", "?", "-", "--", "—"}
)


def is_placeholder(value: object) -> bool:
    return " ".join(str(value or "").split()).lower() in PLACEHOLDERS


def written_name(value: object) -> str:
    """A written teacher name as kept: its spaces tidied, and nothing for a placeholder."""
    said = " ".join(str(value or "").split())
    return "" if said.lower() in PLACEHOLDERS else said
