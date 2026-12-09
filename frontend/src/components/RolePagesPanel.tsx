import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { useState } from "react";

import { HIDDEN_PAGES, PAGES } from "@/components/StudentDatabase";
import { fetchStaffList } from "@/services/staffDirectory";
import { PAGED_ROLES, type PagedRole, type RolePages, fetchRolePages, saveRolePages } from "@/services/rolePages";

const KEY = ["role-pages"];

/**
 * Which pages of Students and Timetables each role sees (9 Dec 2026): a member, a Head of
 * Department, a Head of Programme. One card a role, the pages in their sidebar families, and who
 * holds the role, so a tick is never made blind. Each tick is saved as it is made, as the other
 * settings are; it reaches somebody holding the role the next time they open the app.
 */
export function RolePagesPanel() {
  const client = useQueryClient();
  const held = useQuery({ queryKey: KEY, queryFn: fetchRolePages });
  const staff = useQuery({ queryKey: ["staff-list"], queryFn: fetchStaffList });
  const [savedOnce, setSavedOnce] = useState(false);
  const save = useMutation({
    mutationFn: ({ role, pages }: { role: PagedRole; pages: string[] | null }) => saveRolePages(role, pages),
    onMutate: async ({ role, pages }) => {
      await client.cancelQueries({ queryKey: KEY });
      client.setQueryData<RolePages>(KEY, (current) => (current ? { ...current, [role]: pages } : current));
    },
    onSuccess: (roles) => {
      setSavedOnce(true);
      client.setQueryData(KEY, roles);
    },
    // What the server holds, rather than the change it refused.
    onError: () => void client.invalidateQueries({ queryKey: KEY }),
  });

  const pages = PAGES.filter(({ id }) => !HIDDEN_PAGES.has(id));
  const every = pages.map(({ id }) => id as string);
  // The sidebar's own families, in its order.
  const families = pages.reduce<{ group: string; pages: typeof pages }[]>((list, page) => {
    const family = list.find((entry) => entry.group === page.group);
    if (family) family.pages.push(page);
    else list.push({ group: page.group, pages: [page] });
    return list;
  }, []);

  if (held.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-[#667085]">
        <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Reading the roles…
      </p>
    );
  }
  if (held.isError || !held.data) {
    return (
      <p role="alert" className="text-sm text-[#a6292f]">
        {(held.error as Error | null)?.message ?? "The roles could not be read."}
      </p>
    );
  }
  const roles = held.data;

  return (
    <div className="space-y-4">
      <div className="flex min-h-5 items-center justify-between gap-3">
        <p className="text-xs text-[#475467]">
          An admin of Students and Timetables, and an administrator, always see every page.
        </p>
        <span role="status" className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[#475467]">
          {save.isPending ? (
            <>
              <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Saving…
            </>
          ) : savedOnce && !save.isError ? (
            <>
              <Check size={13} className="text-[#2e7d55]" aria-hidden="true" /> Saved
            </>
          ) : null}
        </span>
      </div>
      {save.isError ? (
        <p role="alert" className="rounded-md border border-[#efc9cb] bg-[#fff5f5] px-3 py-2 text-sm text-[#8f1f25]">
          {(save.error as Error).message}
        </p>
      ) : null}

      {PAGED_ROLES.map(({ role, name, short, about }) => {
        const own = roles[role];
        const chosen = own ?? every;
        const holders = (staff.data?.accounts ?? []).filter((account) => !account.isAdmin && account.apps?.database === role);
        const change = (next: string[] | null) => save.mutate({ role, pages: next });
        return (
          <section key={role} aria-label={name} className="rounded-lg border border-[#d0d5dd] bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h4 className="text-sm font-semibold text-[#171717]">
                {name}
                {short !== name ? <span className="ml-1.5 font-normal text-[#475467]">({short})</span> : null}
              </h4>
              <p className="text-xs tabular-nums text-[#475467]">
                {own === null ? "Every page" : `${chosen.filter((id) => every.includes(id)).length} of ${every.length} pages`}
              </p>
            </div>
            <p className="mt-0.5 text-xs text-[#475467]">{about}</p>
            <p className="mt-1 text-xs text-[#344054]">
              {holders.length ? (
                <>
                  Given to <b>{holders.map((account) => account.name || account.email).join(", ")}</b>
                </>
              ) : (
                <span className="italic text-[#667085]">Nobody has this role yet: give it in Users.</span>
              )}
            </p>

            <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-[#344054]">
              <input type="checkbox" checked={own === null} onChange={(event) => change(event.target.checked ? null : every)} />
              Every page, the ones added later too
            </label>
            <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {families.map((family) => (
                <fieldset key={family.group}>
                  <legend className="text-[11px] font-semibold uppercase tracking-wide text-[#667085]">{family.group}</legend>
                  <div className="mt-1 space-y-1">
                    {family.pages.map(({ id, name: pageName, icon: Icon }) => (
                      <label key={id} className="flex items-center gap-2 text-sm text-[#344054]">
                        <input
                          type="checkbox"
                          aria-label={`${short}: ${pageName}`}
                          checked={chosen.includes(id)}
                          onChange={(event) =>
                            change(every.filter((page) => (page === id ? event.target.checked : chosen.includes(page))))
                          }
                        />
                        <Icon size={14} className="shrink-0 text-[#667085]" aria-hidden="true" />
                        {pageName}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
