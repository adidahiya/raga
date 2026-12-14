import {
  Badge,
  Button,
  Card,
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
  IoArrowDown,
  IoCheckmarkCircle,
  IoDocumentText,
  IoFolderOpen,
  IoSave,
  IoSwapHorizontal,
} from "react-icons/io5";
import { useBoolean } from "usehooks-ts";

import { formatStatNumber } from "../../common/format";
import LoadLibraryForm from "../../components/library/loadLibraryForm";
import { appStore } from "../../store/appStore";
import styles from "./exportView.module.scss";
import { PlaylistTreeSelector } from "./playlistTreeSelector";
import { formatBytes, formatTotalDuration, getBasename, useExportData } from "./useExportData";

export default function ExportView() {
  const useMockData = appStore.use.useMockData();
  const {
    hasNativeLibrary,
    libraryInputFilepath,
    libraryOutputFilepath,
    isBusy,
    selectedIdSet,
    playlistTree,
    topLevelFolders,
    stats,
    isExportComplete,
    lastExportedAt,
    handleTogglePlaylistOrFolder,
    handleSelectAllPlaylists,
    handleClearSelection,
    handleSelectFolderOnly,
    handleOutputFileChange,
    handleOutputPathTextChange,
    handleExport,
  } = useExportData();

  const {
    value: isLibraryDialogOpen,
    setTrue: handleOpenLibraryDialog,
    setValue: handleSetLibraryDialogOpen,
  } = useBoolean(false);

  return (
    <div className={styles.exportGrid}>
      {/* Left Pane: Searchable Playlist & Folder Selector */}
      <Card className={styles.pane}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-micro uppercase tracking-label text-text-muted">
              Playlists to export
            </div>
            <div className="text-body font-semibold text-text-primary">
              {stats.isExportingAll
                ? `All ${stats.totalPlaylistCount.toString()} playlists (default)`
                : `${stats.selectedPlaylistCount.toString()} of ${stats.totalPlaylistCount.toString()} ${pluralize("playlist", stats.totalPlaylistCount)} selected`}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={handleSelectAllPlaylists}>
              Select all
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={handleClearSelection}
              disabled={stats.isExportingAll}
            >
              Reset (All)
            </Button>
          </div>
        </div>

        {topLevelFolders.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-text-muted">Quick pick:</span>
            {topLevelFolders.map((folder) => (
              <Button
                key={folder.id}
                size="sm"
                variant="secondary"
                onClick={() => {
                  handleSelectFolderOnly(folder.id);
                }}
              >
                <IoFolderOpen size={12} />
                {folder.name} ({folder.leafIds.length})
              </Button>
            ))}
          </div>
        )}

        <PlaylistTreeSelector
          nodes={playlistTree}
          selectedIdSet={selectedIdSet}
          onToggleNode={handleTogglePlaylistOrFolder}
        />
        <p className="text-caption text-text-muted">
          Reset restores the full library. Removing the last playlist also restores all playlists.
        </p>
      </Card>

      {/* Right Pane: I/O Pipeline, Preflight Health, BPM Distribution, Genres & Export CTA */}
      <Card className={styles.pane}>
        <div className={styles.rightScroll}>
          <div className="flex flex-col gap-4">
            {/* Input -> Output Pipeline */}
            <section className="flex flex-col gap-2">
              <div className="text-micro uppercase tracking-label text-text-muted">
                Library pipeline
              </div>

              <div className={styles.insetPanel}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <IoDocumentText size={14} className="text-text-muted" />
                    <span className="text-body-sm font-semibold text-text-primary">
                      {hasNativeLibrary ? "Raga Native Library" : "Source Swinsian XML"}
                    </span>
                    <StatusPill
                      tone="success"
                      label={hasNativeLibrary ? "Native Library" : "Loaded"}
                    />
                  </div>
                  {!hasNativeLibrary && (
                    <Button size="sm" variant="ghost" onClick={handleOpenLibraryDialog}>
                      <IoSwapHorizontal size={12} />
                      Change
                    </Button>
                  )}
                </div>
                {hasNativeLibrary ? (
                  <div className="text-body-sm text-text-muted">
                    {formatStatNumber(stats.totalLibraryTrackCount)} tracks &middot;{" "}
                    {formatStatNumber(stats.totalPlaylistCount)} playlists
                  </div>
                ) : (
                  <div className="break-all text-mono-sm text-text-muted">
                    {libraryInputFilepath ?? "No library selected"}
                  </div>
                )}
              </div>

              <div className="flex justify-center text-text-muted">
                <IoArrowDown size={14} />
              </div>

              <div className={styles.insetPanel}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-body-sm font-semibold text-text-primary">
                    Target Rekordbox / Music.app XML
                  </span>
                  <Badge variant="neutral">iTunes Plist XML</Badge>
                </div>
                <div className="flex flex-col gap-2">
                  <Input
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
                </div>
              </div>
            </section>

            <Separator />

            {/* Export Preflight & Metadata Health */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-micro uppercase tracking-label text-text-muted">
                  Selected playlist preflight
                </div>
                {stats.minBpm !== undefined &&
                  stats.maxBpm !== undefined &&
                  stats.avgBpm !== undefined && (
                    <Badge variant="neutral" className="tabular-nums">
                      {stats.minBpm}–{stats.maxBpm} BPM (avg {stats.avgBpm})
                    </Badge>
                  )}
              </div>

              <div className={styles.statGrid}>
                <div className={styles.statTile}>
                  <div className="text-caption text-text-muted">Referenced tracks</div>
                  <div className="text-mono-lg tabular-nums text-text-primary">
                    {formatStatNumber(stats.trackCount)}
                  </div>
                </div>
                <div className={styles.statTile}>
                  <div className="text-caption text-text-muted">Runtime</div>
                  <div className="text-mono-lg tabular-nums text-text-primary">
                    {formatTotalDuration(stats.totalDurationMs)}
                  </div>
                </div>
                <div className={styles.statTile}>
                  <div className="text-caption text-text-muted">Audio size</div>
                  <div className="text-mono-lg tabular-nums text-text-primary">
                    {formatBytes(stats.totalSizeBytes)}
                  </div>
                </div>
              </div>

              <p className="text-caption text-text-muted">
                {stats.isExportingAll
                  ? "Full-library totals shown."
                  : "Statistics reflect unique tracks referenced by the selected playlists."}{" "}
                The XML retains the full track catalog; audio files are not copied.
              </p>

              <div className={styles.insetPanel}>
                <div className="flex flex-col gap-2.5">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-caption text-text-secondary">BPM coverage</span>
                      <div className="flex items-center gap-1.5">
                        {stats.missingBpmCount > 0 && (
                          <Badge variant="warm">
                            <IoAlertCircle size={11} />
                            {stats.missingBpmCount} missing
                          </Badge>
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
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-caption text-text-secondary">Genre coverage</span>
                      <div className="flex items-center gap-1.5">
                        {stats.missingGenreCount > 0 && (
                          <Badge variant="warm">
                            <IoAlertCircle size={11} />
                            {stats.missingGenreCount} missing
                          </Badge>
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
              </div>
            </section>

            {/* BPM Distribution Histogram */}
            <section className="flex flex-col gap-2">
              <div className="text-micro uppercase tracking-label text-text-muted">
                BPM distribution
              </div>
              <div className={styles.insetPanel}>
                <div className="flex flex-col gap-1.5">
                  {stats.bpmBuckets.map((bucket) => (
                    <div key={bucket.label} className={styles.histogramRow}>
                      <span className="text-mono-sm tabular-nums text-text-muted">
                        {bucket.label}
                      </span>
                      <Progress value={bucket.pct} color="accent" size="sm" />
                      <span className="text-right text-mono-sm tabular-nums text-text-primary">
                        {bucket.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Top Genre Tags */}
            {stats.topGenres.length > 0 && (
              <section className="flex flex-col gap-2">
                <div className="text-micro uppercase tracking-label text-text-muted">
                  Top genres in export
                </div>
                <div className={styles.insetPanel}>
                  <div className="flex flex-wrap gap-1.5">
                    {stats.topGenres.map((item) => (
                      <Badge key={item.genre} variant="neutral">
                        {item.genre} ({item.count})
                      </Badge>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Sticky Primary Export Action */}
        <div className="flex shrink-0 flex-col gap-1.5 pt-2">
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
              Export {stats.selectedPlaylistCount}{" "}
              {pluralize("playlist", stats.selectedPlaylistCount)} for Rekordbox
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
      </Card>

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
