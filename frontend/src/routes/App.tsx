import { useMutation } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, CheckCircle2, Download, FileText, Loader2, RotateCcw, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";

import { AppSidebar } from "@/components/AppSidebar";
import { CourseSummary } from "@/components/CourseSummary";
import { FileDropzone } from "@/components/FileDropzone";
import { RosterTable } from "@/components/RosterTable";
import { StaffMenu } from "@/components/StaffMenu";
import { StaffSettings } from "@/components/StaffSettings";
import { CopyProdButton } from "@/components/CopyProdButton";
import { HeaderSemester } from "@/components/HeaderSemester";
import { PortalSyncButton } from "@/components/PortalSyncButton";
import { StaleSyncWarning } from "@/components/StaleSyncWarning";
import { SyllabusBuilder } from "@/components/SyllabusBuilder";
import { SyncRunDriver } from "@/components/SyncRunDriver";
import { ProgrammeCodesReady } from "@/components/ProgrammeCodesReady";
import { StudentDatabase } from "@/components/StudentDatabase";
import { useStaffUser } from "@/components/useStaffUser";
import { appsFor } from "@/routes/apps";
import { handbookUrl } from "@/routes/handbookRoute";
import { ToolId, toolFromLocation, type SettingsSection } from "@/routes/toolRoute";
import { leave } from "@/services/leaveGuard";
import { getRun, isRunning, subscribe } from "@/services/syncRun";
import {
  BatchRosterPreview,
  BatchRosterPreviewItem,
  downloadRosterWorkbook,
  downloadRosterWorkbooks,
  exportRosterWorkbooks,
  LocalExportResult,
  previewRosterBatch,
} from "@/services/rosters";

export function App() {
  const [activeTool, setActiveTool] = useState<ToolId | null>(() => toolFromLocation(window.location.pathname, window.location.hash));
  const [appSearch, setAppSearch] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [batch, setBatch] = useState<BatchRosterPreview | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [exportResult, setExportResult] = useState<LocalExportResult | null>(null);
  const [syllabusHeaderCollapsed, setSyllabusHeaderCollapsed] = useState(false);

  const previewMutation = useMutation({
    mutationFn: previewRosterBatch,
    onSuccess: (result) => {
      setBatch(result);
      const firstSuccess = result.files.findIndex((item) => item.ok);
      setActiveIndex(firstSuccess >= 0 ? firstSuccess : 0);
    },
  });

  const downloadMutation = useMutation({
    mutationFn: async (selectedFiles: File[]) => {
      if (selectedFiles.length === 1) {
        await downloadRosterWorkbook(selectedFiles[0]);
        return;
      }
      await downloadRosterWorkbooks(selectedFiles);
    },
  });
  const exportMutation = useMutation({
    mutationFn: exportRosterWorkbooks,
    onSuccess: setExportResult,
  });

  function handleFiles(nextFiles: File[]) {
    setFiles(nextFiles);
    setBatch(null);
    setActiveIndex(0);
    setExportResult(null);
    previewMutation.mutate(nextFiles);
  }

  function reset() {
    setFiles([]);
    setBatch(null);
    setActiveIndex(0);
    setExportResult(null);
    previewMutation.reset();
    downloadMutation.reset();
    exportMutation.reset();
  }

  const busy = previewMutation.isPending || downloadMutation.isPending || exportMutation.isPending;
  const error = previewMutation.error?.message ?? downloadMutation.error?.message ?? exportMutation.error?.message;
  const activeItem = batch?.files[activeIndex] ?? null;
  const activePreview = activeItem?.ok ? activeItem.preview ?? null : null;
  const successCount = batch?.successCount ?? 0;
  const downloadLabel = files.length > 1 ? "Download ZIP" : "Download Excel";

  useEffect(() => {
    // The two addresses that used to open the part-time teacher database when it was an
    // application of its own. Both now name the page it became.
    if (window.location.hash === "#/requisition" || window.location.hash === "#/teachers") {
      window.location.hash = "/database/part-time-teachers";
    }
    const handleLocationChange = () => setActiveTool(toolFromLocation(window.location.pathname, window.location.hash));
    window.addEventListener("popstate", handleLocationChange);
    window.addEventListener("hashchange", handleLocationChange);
    return () => {
      window.removeEventListener("popstate", handleLocationChange);
      window.removeEventListener("hashchange", handleLocationChange);
    };
  }, []);

  // A new screen starts at the top. Done before paint, so the page never appears
  // at the old scroll position and then jumps.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTool]);

  function openTool(tool: ToolId) {
    window.location.hash = `/${tool}`;
  }

  /** Settings, opened on the page the menu entry names. */
  function openSettings(section: SettingsSection) {
    window.location.hash = `/settings/${section}`;
  }

  function openApp(app: ToolId | "handbook") {
    if (app === "handbook") {
      window.location.assign(handbookUrl(window.location.hostname));
      return;
    }
    openTool(app);
  }

  function showAllApps() {
    window.history.pushState({}, "", "/");
    setActiveTool(null);
    setSyllabusHeaderCollapsed(false);
  }

  const compactSyllabusHeader = activeTool === "syllabus" && syllabusHeaderCollapsed;
  // Whether a portal sync is still going, so its button stays in sight even after the
  // coordinator has left the pages it refreshes.
  const [syncing, setSyncing] = useState(() => isRunning(getRun()));
  useEffect(() => subscribe((run) => setSyncing(isRunning(run))), []);
  const isPicker = activeTool === null;
  // Any screen with a left pane needs the pane to end where the window does, so the
  // account menu at its foot is reachable. Guessing the header's height got that wrong;
  // letting the column flex around it cannot.
  //
  // The picker belongs here too: it has the same pane, and on a wide window its header
  // copy of the menu is hidden, so a page that scrolls put the only way to reach the
  // menu below the fold.
  const shell =
    activeTool === "syllabus" || activeTool === "database" || isPicker
      ? "flex h-screen min-h-0 flex-col overflow-hidden"
      : "min-h-screen";

  return (
    <main className={`${shell} bg-[#f7f8fa]`}>
      {/* A portal sync outlives the page that started it, so something above every page
          has to pick an unfinished one up. It draws nothing. */}
      <SyncRunDriver />
      <header className={`shrink-0 border-b border-[#d9dee7] bg-white ${compactSyllabusHeader ? "hidden" : ""}`}>
        {/*
          * Full width, not a centred column: the panes below the header run to the edges
          * of the window, and a header that stopped short of them left the way back
          * floating in the middle of nothing on a wide screen. The padding is the pane's
          * own, so All apps starts where "Students and timetables" starts.
          */}
        {/*
          * On a phone, one row: the way back as an arrow, the mark, a smaller title, and the
          * buttons on the right. It was three stacked rows there — a third of the screen gone
          * before any page began, and the account menu pushed off its edge.
          */}
        <div data-testid="app-header" className={`flex flex-row items-center justify-between gap-2 px-3 transition-[padding,gap] duration-200 sm:gap-3 sm:px-6 ${compactSyllabusHeader ? "py-2" : "py-2 sm:py-5"}`}>
          <div className="flex min-w-0 items-center gap-2 sm:gap-3.5">
            {/* The way back stands before everything, where a way back is looked for. */}
            {activeTool ? (
              <button
                type="button"
                onClick={() => leave(showAllApps)}
                aria-label="All apps"
                className="inline-flex shrink-0 items-center gap-2 rounded-md border border-[#d9dee7] bg-white px-2.5 py-2 text-sm font-semibold text-[#1f4e79] shadow-sm hover:bg-[#f2f7fb] sm:mr-1 sm:px-3"
              >
                <span aria-hidden="true">←</span> <span className="hidden sm:inline">All apps</span>
              </button>
            ) : null}
            {/*
              * The SCEN mark stands beside the university's name, never merged into it:
              * they are two identities, and the guidance is explicit that the Sorbonne
              * lockup keeps its own weight. The mark folds away with the rest of the
              * header when the syllabus editor asks for the room.
              */}
            <img
              src="/assets/logos/coordinator-tools-mark.svg"
              alt=""
              className={`w-auto shrink-0 transition-[height] duration-200 ${compactSyllabusHeader ? "h-7" : "h-8 sm:h-11"}`}
            />
            <div className="min-w-0">
              <p className={`text-xs font-semibold uppercase tracking-normal text-[#a6292f] ${compactSyllabusHeader ? "hidden" : "hidden sm:block"}`}>Sorbonne University Abu Dhabi</p>
              {/* On a phone the mark says whose tools these are; the name, cut short, only crowded it. */}
              <h1 className={`truncate font-semibold tracking-normal text-[#171717] transition-[font-size,margin] duration-200 ${compactSyllabusHeader ? "text-base" : "sr-only sm:not-sr-only sm:mt-1 sm:text-2xl"}`}>
                Academic Coordinator Tools
              </h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {/*
              * Portal sync belongs to the student pages, and stays in sight anywhere while
              * a run it started is still going, so its report can be read wherever the
              * coordinator has gone since.
              */}
            {/* The semester every page is on, and the one Portal sync asks about: chosen once, here. */}
            {activeTool === "database" ? <HeaderSemester /> : null}
            {activeTool === "database" || syncing ? <PortalSyncButton /> : null}
            {/*
              * And said out loud, once, when the pages have gone old enough that they
              * should not be worked from. Beside the button whose age it is about.
              */}
            {activeTool === "database" ? <StaleSyncWarning /> : null}
            {/* Development only, and gone from a production build entirely. */}
            {activeTool === "database" ? <CopyProdButton /> : null}
            {/*
              * Who is signed in lives at the foot of the pane. The header keeps a copy
              * only where the pane is not on screen at all — below `lg`, where it hides —
              * so the account is reachable there and duplicated nowhere else.
              */}
            <div className="lg:hidden">
              <StaffMenu onOpenSettings={openSettings} />
            </div>
          </div>
        </div>
      </header>

      {isPicker ? (
        <div className="flex min-h-0 flex-1">
          <AppSidebar onOpen={openApp} onOpenSettings={openSettings} />
          <div className="min-w-0 flex-1 overflow-y-auto">
            <AppWelcome search={appSearch} onSearch={setAppSearch} onOpen={openApp} />
          </div>
        </div>
      ) : activeTool === "settings" ? (
        <StaffSettings />
      ) : activeTool === "roster" ? <div className="grid w-full gap-6 page-gutters [--page-cap:98rem] [--page-pad:1rem] sm:[--page-pad:1.5rem] lg:[--page-pad:2rem] py-3 lg:grid-cols-[360px_1fr]">
        <aside className="space-y-4">
          <section className="rounded-lg border border-[#d9dee7] bg-white p-4">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#171717]">Roster Converter</h2>
              <button
                type="button"
                onClick={reset}
                disabled={busy && files.length === 0}
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#d9dee7] text-[#424956] hover:bg-[#f2f4f7] disabled:opacity-40"
                title="Reset"
                aria-label="Reset"
              >
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            </div>

            <FileDropzone files={files} onFiles={handleFiles} disabled={busy} />

            <button
              type="button"
              disabled={files.length === 0 || successCount === 0 || busy}
              onClick={() => downloadMutation.mutate(files)}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#1f4e79] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#183f63] disabled:bg-[#9ba8b5]"
            >
              {downloadMutation.isPending ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
              {downloadLabel}
            </button>
            <button
              type="button"
              disabled={files.length === 0 || successCount === 0 || busy}
              onClick={() => exportMutation.mutate(files)}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#b7bec8] bg-white px-4 py-2.5 text-sm font-semibold text-[#1f4e79] hover:bg-[#f2f7fb] disabled:text-[#9ba8b5]"
            >
              {exportMutation.isPending ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}
              Save Locally
            </button>
          </section>

          <StatusPanel
            busy={busy}
            error={error}
            batch={batch}
            fileCount={files.length}
            isPreviewing={previewMutation.isPending}
            isDownloading={downloadMutation.isPending}
            isExporting={exportMutation.isPending}
            exportResult={exportResult}
          />

          {batch ? (
            <FileQueue
              items={batch.files}
              activeIndex={activeIndex}
              onSelect={setActiveIndex}
            />
          ) : null}
        </aside>

        <section className="min-w-0 space-y-5">
          {activePreview ? (
            <>
              <CourseSummary courseInfo={activePreview.courseInfo} rowCount={activePreview.rowCount} pageCount={activePreview.pageCount} />
              <RosterTable rows={activePreview.rows} />
            </>
          ) : activeItem && !activeItem.ok ? (
            <ErrorState item={activeItem} />
          ) : (
            <div className="flex min-h-[520px] items-center justify-center rounded-lg border border-[#d9dee7] bg-white px-6 text-center">
              <div className="max-w-sm">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-[#e8edf3] text-[#1f4e79]">
                  <FileText size={24} aria-hidden="true" />
                </div>
                <h2 className="text-lg font-semibold text-[#171717]">No roster loaded</h2>
                <p className="mt-2 text-sm leading-6 text-[#667085]">Select one or more generated Course Class Roster PDFs to preview extracted tables.</p>
              </div>
            </div>
          )}
        </section>
      </div> : activeTool === "database" ? (
        <ProgrammeCodesReady>
          <StudentDatabase onOpenSettings={openSettings} />
        </ProgrammeCodesReady>
      ) : <div className="min-h-0 flex-1"><SyllabusBuilder /></div>}
    </main>
  );
}

function AppWelcome({
  search,
  onSearch,
  onOpen,
}: {
  search: string;
  onSearch: (value: string) => void;
  onOpen: (app: ToolId | "handbook") => void;
}) {
  const normalizedSearch = search.trim().toLowerCase();
  const granted = appsFor(useStaffUser());
  const visibleApps = granted.filter((app) => `${app.name} ${app.description} ${app.keywords}`.toLowerCase().includes(normalizedSearch));

  return (
    <section className="w-full page-gutters [--page-cap:98rem] [--page-pad:1rem] sm:[--page-pad:1.5rem] lg:[--page-pad:2rem] py-3">
      <div className="max-w-2xl">
        <p className="text-sm font-semibold text-[#a6292f]">Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-[#171717]">Choose an app</h2>
        <p className="mt-3 text-base leading-7 text-[#667085]">Tools for preparing, checking, and maintaining SCEN academic records.</p>
      </div>

      <label className="relative mt-7 block max-w-xl">
        <span className="sr-only">Search apps</span>
        <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#667085]" size={19} aria-hidden="true" />
        <input
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Search apps"
          className="w-full rounded-lg border border-[#c8d0db] bg-white py-3 pl-11 pr-4 text-sm text-[#1f2937] shadow-sm outline-none placeholder:text-[#7d8796] focus:border-[#1f4e79] focus:ring-3 focus:ring-[#dceaf6]"
        />
      </label>

      <div className="mt-7 grid gap-5 md:grid-cols-2">
        {visibleApps.map((app) => {
          const Icon = app.icon;
          return (
            <button
              type="button"
              key={app.id}
              onClick={() => onOpen(app.id)}
              className="group flex min-h-56 flex-col rounded-xl border border-[#d9dee7] bg-white p-6 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#9fb5ca] hover:shadow-md focus:outline-none focus:ring-3 focus:ring-[#dceaf6]"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#eaf1f8] text-[#1f4e79]">
                <Icon size={22} aria-hidden="true" />
              </span>
              <span className="mt-5 text-lg font-semibold text-[#171717]">{app.name}</span>
              <span className="mt-2 text-sm leading-6 text-[#667085]">{app.description}</span>
              <span className="mt-auto inline-flex items-center gap-2 pt-6 text-sm font-semibold text-[#1f4e79]">Open app <ArrowRight size={16} aria-hidden="true" /></span>
            </button>
          );
        })}
      </div>

      {visibleApps.length === 0 ? (
        <div className="mt-7 rounded-lg border border-dashed border-[#c8d0db] bg-white px-6 py-10 text-center text-sm text-[#667085]">
          {/* Nothing granted and nothing searched for are different empty workspaces, and
              somebody who has been given nothing should be told so rather than left looking. */}
          {granted.length === 0
            ? "You have not been given any apps yet. Ask whoever administers the platform to give you the ones you need."
            : `No apps match \u201c${search}\u201d.`}
        </div>
      ) : null}
    </section>
  );
}

function StatusPanel({
  busy,
  error,
  batch,
  fileCount,
  isPreviewing,
  isDownloading,
  isExporting,
  exportResult,
}: {
  busy: boolean;
  error?: string;
  batch: BatchRosterPreview | null;
  fileCount: number;
  isPreviewing: boolean;
  isDownloading: boolean;
  isExporting: boolean;
  exportResult: LocalExportResult | null;
}) {
  const statusText = isPreviewing
    ? "Reading PDF"
    : isDownloading
      ? "Creating workbook"
      : isExporting
        ? "Saving files"
        : batch
          ? "Ready"
          : fileCount > 0
            ? "Waiting"
            : "Idle";
  const fileText = fileCount === 0 ? "No files selected" : fileCount === 1 ? "1 file selected" : `${fileCount} files selected`;

  return (
    <section className="rounded-lg border border-[#d9dee7] bg-white p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#eef1f5] text-[#424956]">
          {busy ? (
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          ) : error ? (
            <AlertCircle size={18} className="text-[#a6292f]" aria-hidden="true" />
          ) : batch && batch.failureCount === 0 ? (
            <CheckCircle2 size={18} className="text-[#24805a]" aria-hidden="true" />
          ) : batch ? (
            <AlertCircle size={18} className="text-[#b7791f]" aria-hidden="true" />
          ) : (
            <FileText size={18} aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#171717]">{statusText}</div>
          <div className="truncate text-xs text-[#667085]">{fileText}</div>
        </div>
      </div>
      {error ? (
        <div className="mt-4 rounded-md border border-[#efc9cb] bg-[#fff5f5] px-3 py-2 text-sm text-[#8f1f25]">{error}</div>
      ) : null}
      {exportResult ? (
        <div className="mt-4 rounded-md border border-[#c8e4d5] bg-[#f3fbf6] px-3 py-2 text-sm text-[#1f6f4a]">
          Saved to <span className="break-all font-medium">{exportResult.path}</span>
        </div>
      ) : null}
      {batch ? (
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <Metric label="Converted" value={batch.successCount} />
          <Metric label="Needs review" value={batch.failureCount} />
        </div>
      ) : null}
    </section>
  );
}

function FileQueue({
  items,
  activeIndex,
  onSelect,
}: {
  items: BatchRosterPreviewItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  return (
    <section className="rounded-lg border border-[#d9dee7] bg-white p-4">
      <h2 className="mb-3 text-base font-semibold text-[#171717]">Uploaded Files</h2>
      <div className="space-y-2">
        {items.map((item, index) => (
          <button
            type="button"
            key={`${item.filename}-${index}`}
            onClick={() => onSelect(index)}
            className={[
              "flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left transition",
              activeIndex === index ? "border-[#1f4e79] bg-[#eef5fb]" : "border-[#edf0f4] bg-white hover:bg-[#f7f8fa]",
            ].join(" ")}
          >
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#eef1f5]">
              {item.ok ? (
                <CheckCircle2 size={15} className="text-[#24805a]" aria-hidden="true" />
              ) : (
                <AlertCircle size={15} className="text-[#a6292f]" aria-hidden="true" />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-[#171717]">{item.filename}</span>
              <span className="mt-0.5 block text-xs text-[#667085]">
                {item.ok ? `${item.preview?.rowCount ?? 0} rows` : "Could not parse"}
              </span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function ErrorState({ item }: { item: BatchRosterPreviewItem }) {
  return (
    <div className="flex min-h-[520px] items-center justify-center rounded-lg border border-[#efc9cb] bg-white px-6 text-center">
      <div className="max-w-md">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-md bg-[#fff5f5] text-[#a6292f]">
          <AlertCircle size={24} aria-hidden="true" />
        </div>
        <h2 className="break-words text-lg font-semibold text-[#171717]">{item.filename}</h2>
        <p className="mt-2 text-sm leading-6 text-[#8f1f25]">{item.error ?? "This file could not be converted."}</p>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-[#edf0f4] px-3 py-2">
      <div className="text-xs uppercase tracking-normal text-[#667085]">{label}</div>
      <div className="mt-1 text-lg font-semibold text-[#171717]">{value}</div>
    </div>
  );
}
