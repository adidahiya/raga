import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FileInput,
  Input,
  Progress,
  Separator,
  Spinner,
  StatusPill,
} from "@adahiya/raga-design-system";
import pluralize from "pluralize";
import {
  IoAlertCircle,
  IoCheckmarkCircle,
  IoDocumentText,
  IoSave,
  IoSwapHorizontal,
} from "react-icons/io5";
import { useBoolean } from "usehooks-ts";

import { formatStatNumber } from "../../common/format";
import LoadLibraryForm from "../../components/library/loadLibraryForm";
import { appStore } from "../../store/appStore";
import styles from "./exportView.module.scss";
import { PlaylistTreeSelector } from "./playlistTreeSelector";
import { formatBytes, getBasename, useExportData } from "./useExportData";

export default function ExportView() {
  const useMockData = appStore.use.useMockData();
  const {
    hasNativeLibrary,
    libraryInputFilepath,
    libraryOutputFilepath,
    isBusy,
    selectedIdSet,
    playlistTree,
    stats,
    isExportComplete,
    lastExportedAt,
    handleTogglePlaylistOrFolder,
    handleClearSelection,
    handleOutputFileChange,
    handleOutputPathTextChange,
    handleExport,
  } = useExportData();

  const {
    value: isLibraryDialogOpen,
    setTrue: handleOpenLibraryDialog,
    setValue: handleSetLibraryDialogOpen,
  } = useBoolean(false);

  const excludedCount = stats.totalPlaylistCount - stats.selectedPlaylistCount;

  return (
    <div className={styles.exportGrid}>
      {/* Left Pane: Quiet Multi-Select Playlist Tree */}
      <section className={styles.leftPane} aria-label="Playlists to export">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="text-title text-text-primary">Playlists</h2>
            <span className="truncate text-body-sm tabular-nums text-text-muted">
              {stats.isExportingAll
                ? `All ${formatStatNumber(stats.totalPlaylistCount)}`
                : `${formatStatNumber(stats.selectedPlaylistCount)} of ${formatStatNumber(stats.totalPlaylistCount)} · ${formatStatNumber(excludedCount)} excluded`}
            </span>
          </div>

          {!stats.isExportingAll && (
            <Button size="sm" variant="ghost" onClick={handleClearSelection}>
              Reset to all
            </Button>
          )}
        </div>

        <PlaylistTreeSelector
          nodes={playlistTree}
          selectedIdSet={selectedIdSet}
          onToggleNode={handleTogglePlaylistOrFolder}
        />
      </section>

      {/* Right Pane: Export Destination, Metadata Preflight, BPM Distribution & Genres */}
      <aside className={styles.rightPane} aria-label="Export settings and preflight">
        <div className={styles.rightScroll}>
          <div className="flex flex-col gap-6">
            {/* Source & Destination */}
            <section className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <IoDocumentText size={14} className="shrink-0 text-text-muted" />
                    <span className="text-body-sm font-semibold text-text-primary">
                      {hasNativeLibrary ? "Raga Native Library" : "Source Swinsian XML"}
                    </span>
                    <StatusPill tone="success" label={hasNativeLibrary ? "Native" : "Loaded"} />
                  </div>
                  {hasNativeLibrary ? (
                    <div className="mt-1 text-caption tabular-nums text-text-muted">
                      {formatStatNumber(stats.totalLibraryTrackCount)} tracks &middot;{" "}
                      {formatStatNumber(stats.totalPlaylistCount)} playlists
                    </div>
                  ) : (
                    <div className="mt-1 break-all text-mono-sm text-text-muted">
                      {libraryInputFilepath ?? "No library selected"}
                    </div>
                  )}
                </div>

                {!hasNativeLibrary && (
                  <Button size="sm" variant="ghost" onClick={handleOpenLibraryDialog}>
                    <IoSwapHorizontal size={12} />
                    Change
                  </Button>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="export-output-path"
                    className="text-body-sm font-semibold text-text-primary"
                  >
                    Output Rekordbox / Music.app XML
                  </label>
                  <span className="text-caption text-text-muted">iTunes Plist XML</span>
                </div>
                <Input
                  id="export-output-path"
                  value={libraryOutputFilepath ?? ""}
                  onChange={(event) => {
                    handleOutputPathTextChange(event.currentTarget.value);
                  }}
                  placeholder="/path/to/ModifiedLibrary.xml"
                  aria-label="Output XML file path"
                />
                <FileInput
                  placeholder={`Browse to replace ${getBasename(libraryOutputFilepath)}`}
                  fullWidth={true}
                  onChange={handleOutputFileChange}
                />
                <p className="text-caption text-text-muted">
                  Writes playlist and metadata XML only; audio files stay in place.
                </p>
              </div>
            </section>

            <Separator />

            {/* Library Preflight & Metadata Health */}
            <section className="flex flex-col gap-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-body-sm font-semibold text-text-primary">Metadata preflight</h3>
                {stats.avgBpm !== undefined && (
                  <span className="text-mono-sm tabular-nums text-text-muted">
                    avg {stats.avgBpm} BPM
                  </span>
                )}
              </div>

              <div className={styles.statRow}>
                <div>
                  <div className="text-caption text-text-muted">Tracks</div>
                  <div className="text-mono-lg tabular-nums text-text-primary">
                    {formatStatNumber(stats.trackCount)}
                  </div>
                </div>
                <div>
                  <div className="text-caption text-text-muted">Audio size</div>
                  <div className="text-mono-lg tabular-nums text-text-primary">
                    {formatBytes(stats.totalSizeBytes)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-caption text-text-secondary">BPM coverage</span>
                    <div className="flex items-center gap-2">
                      {stats.missingBpmCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-caption tabular-nums text-text-warm">
                          <IoAlertCircle size={12} />
                          {formatStatNumber(stats.missingBpmCount)} missing
                        </span>
                      )}
                      <span className="text-mono-sm tabular-nums text-text-primary">
                        {stats.bpmCoveragePct}%
                      </span>
                    </div>
                  </div>
                  <Progress
                    value={stats.bpmCoveragePct}
                    color={stats.missingBpmCount === 0 ? "success" : "warning"}
                    size="sm"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-caption text-text-secondary">Genre coverage</span>
                    <div className="flex items-center gap-2">
                      {stats.missingGenreCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-caption tabular-nums text-text-warm">
                          <IoAlertCircle size={12} />
                          {formatStatNumber(stats.missingGenreCount)} missing
                        </span>
                      )}
                      <span className="text-mono-sm tabular-nums text-text-primary">
                        {stats.genreCoveragePct}%
                      </span>
                    </div>
                  </div>
                  <Progress
                    value={stats.genreCoveragePct}
                    color={stats.missingGenreCount === 0 ? "success" : "warm"}
                    size="sm"
                  />
                </div>
              </div>
            </section>

            <Separator />

            {/* BPM Distribution Histogram */}
            <section className="flex flex-col gap-2.5">
              <h3 className="text-body-sm font-semibold text-text-primary">BPM distribution</h3>
              <div className="flex flex-col gap-2">
                {stats.bpmBuckets.map((bucket) => (
                  <div key={bucket.label} className={styles.histogramRow}>
                    <span className="text-mono-sm tabular-nums text-text-muted">
                      {bucket.label}
                    </span>
                    <Progress value={bucket.pct} color="accent" size="sm" />
                    <span className="text-right text-mono-sm tabular-nums text-text-secondary">
                      {formatStatNumber(bucket.count)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Top Genre Tags */}
            {stats.topGenres.length > 0 && (
              <>
                <Separator />
                <section className="flex flex-col gap-2.5">
                  <h3 className="text-body-sm font-semibold text-text-primary">Top genres</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {stats.topGenres.map((item) => (
                      <span key={item.genre} className={styles.genreChip}>
                        <span>{item.genre}</span>
                        <span className="text-mono-sm tabular-nums text-text-muted">
                          {formatStatNumber(item.count)}
                        </span>
                      </span>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        </div>

        {/* Sticky Primary Export Action */}
        <div className={styles.stickyFooter}>
          {isExportComplete ? (
            <Button
              size="lg"
              variant="secondary"
              className="w-full text-success"
              onClick={handleExport}
            >
              <IoCheckmarkCircle size={18} />
              {useMockData ? "Preview complete" : "Export complete"} · Export again
            </Button>
          ) : (
            <Button
              size="lg"
              variant="primary"
              className="w-full"
              onClick={handleExport}
              disabled={isBusy || !libraryOutputFilepath?.trim()}
            >
              {isBusy ? <Spinner size="xs" /> : <IoSave size={16} />}
              {stats.isExportingAll
                ? `Export all ${formatStatNumber(stats.selectedPlaylistCount)} ${pluralize("playlist", stats.selectedPlaylistCount)}`
                : `Export ${formatStatNumber(stats.selectedPlaylistCount)} ${pluralize("playlist", stats.selectedPlaylistCount)}`}
            </Button>
          )}
          {lastExportedAt && (
            <div className="text-center text-caption text-text-muted">
              {useMockData ? "Simulated export of" : "Last written to"}{" "}
              {getBasename(libraryOutputFilepath)} at {lastExportedAt.toLocaleTimeString()}
            </div>
          )}
          {useMockData && (
            <p className="text-center text-caption text-text-muted">
              Demo library · Export is simulated; no file is written.
            </p>
          )}
        </div>
      </aside>

      <Dialog open={isLibraryDialogOpen} onOpenChange={handleSetLibraryDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Select a different Swinsian library</DialogTitle>
            <DialogDescription>
              Load another Swinsian XML library file to export playlists for Rekordbox.
            </DialogDescription>
          </DialogHeader>
          <LoadLibraryForm />
        </DialogContent>
      </Dialog>
    </div>
  );
}
ExportView.displayName = "ExportView";
