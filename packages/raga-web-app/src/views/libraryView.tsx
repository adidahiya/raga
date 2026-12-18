import { Card, Separator } from "@adahiya/raga-design-system";
import classNames from "classnames";
import { memo, useCallback, useEffect } from "react";
import { IoList } from "react-icons/io5";
import { Panel, PanelGroup } from "react-resizable-panels";

import { formatStatNumber } from "../common/format";
import { AudioPlayer } from "../components/audioPlayer/audioPlayer";
import { AudioPlayerControls } from "../components/audioPlayer/audioPlayerControls";
import { AudioPlayerNowPlaying } from "../components/audioPlayer/audioPlayerNowPlaying";
import { TrackTempoControl } from "../components/audioPlayer/trackTempoControl";
import { ResizeHandle } from "../components/common";
import EmptyState from "../components/common/emptyState";
import { TrackInspectorPanel } from "../components/inspector/trackInspectorPanel";
import AudioAnalyzerStatus from "../components/library/audioAnalyzerStatus";
import AudioFilesServerControls from "../components/library/audioFilesServerControls";
import { NativeSidebarSection } from "../components/nativeLibrary/nativeSidebarSection";
import PlaylistTable from "../components/playlistTable/playlistTable";
import TrackTable from "../components/trackTable/trackTable";
import { useMasterPlaylist } from "../hooks";
import useSelectedTrackDef from "../hooks/useSelectedTrackDef";
import { appStore } from "../store/appStore";
import styles from "./libraryView.module.scss";

export default function LibraryView() {
  const legacyLibrary = appStore.use.library();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const isInspectorOpen = appStore.use.isInspectorOpen();
  const setSelectedPlaylistId = appStore.use.setSelectedPlaylistId();
  const toggleInspector = appStore.use.toggleInspector();

  const hasNativeLibrary =
    nativeLibraryStatus === "ready" &&
    (Object.keys(tracksById).length > 0 || Object.keys(playlistsById).length > 0);
  const showLegacyPlaylists = legacyLibrary !== undefined && !hasNativeLibrary;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        toggleInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [toggleInspector]);

  const handlePlaylistSelect = useCallback(
    (playlistIds: string[]) => {
      if (playlistIds.length === 0) {
        setSelectedPlaylistId(undefined);
      } else {
        setSelectedPlaylistId(playlistIds[0]);
      }
    },
    [setSelectedPlaylistId],
  );

  return (
    <Card className={classNames("p-0", styles.library)}>
      <div className={classNames("flex flex-col gap-0", styles.libraryStack)}>
        <LibraryAudioPlayerHeader />
        <Separator orientation="horizontal" />
        <AudioPlayer />
        <Separator orientation="horizontal" />
        <div className="flex min-h-0 flex-1">
          <PanelGroup direction="horizontal" className="min-w-0 flex-1">
            <Panel
              id="library-left-sidebar"
              order={1}
              className={styles.librarySidebar}
              defaultSize={22}
              minSize={16}
              maxSize={40}
            >
              <NativeSidebarSection />
              {showLegacyPlaylists && (
                <>
                  <Separator orientation="horizontal" />
                  <PlaylistTable
                    selectionMode="single"
                    onSelect={handlePlaylistSelect}
                    className="min-h-0 flex-1"
                  />
                </>
              )}
              <LibrarySidebarFooter />
            </Panel>
            <ResizeHandle />
            <Panel id="library-track-table" order={2} minSize={30}>
              <LibraryTrackTablePanel />
            </Panel>
            {isInspectorOpen && (
              <>
                <ResizeHandle />
                <Panel
                  id="library-right-inspector"
                  order={3}
                  defaultSize={22}
                  minSize={16}
                  maxSize={40}
                >
                  <TrackInspectorPanel />
                </Panel>
              </>
            )}
          </PanelGroup>
        </div>
      </div>
    </Card>
  );
}
LibraryView.displayName = "LibraryView";

export const LibraryAudioPlayerHeader = memo(function LibraryAudioPlayerHeader() {
  const selectedTrack = useSelectedTrackDef();

  return (
    <div className="flex items-center justify-between gap-4 px-3 py-1.5">
      {selectedTrack === undefined ? (
        <div />
      ) : (
        <AudioPlayerNowPlaying selectedTrack={selectedTrack} />
      )}
      <div className="flex shrink-0 items-center gap-2">
        <TrackTempoControl trackDef={selectedTrack} />
        {selectedTrack !== undefined && <Separator orientation="vertical" className="h-4" />}
        <AudioPlayerControls />
      </div>
    </div>
  );
});
LibraryAudioPlayerHeader.displayName = "LibraryAudioPlayerHeader";

const LibraryTrackTablePanel = memo(function LibraryTrackTablePanel() {
  const selectedPlaylistId = appStore.use.selectedPlaylistId();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();

  if (selectedPlaylistId === undefined && nativeLibraryStatus !== "ready") {
    return (
      <EmptyState
        className={styles.emptyState}
        title="Playlist tracks"
        description="Select a playlist to view tracks"
        icon={<IoList size={48} />}
      />
    );
  }

  return <TrackTable playlistId={selectedPlaylistId ?? "virtual:all"} />;
});
LibraryTrackTablePanel.displayName = "LibraryTrackTablePanel";

const LibrarySidebarFooter = memo(function LibrarySidebarFooter() {
  const masterPlaylist = useMasterPlaylist();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const nativeTrackCount = Object.keys(tracksById).length;

  const totalTrackCount =
    nativeLibraryStatus === "ready" && nativeTrackCount > 0
      ? nativeTrackCount
      : masterPlaylist?.["Playlist Items"].length;

  if (totalTrackCount === undefined) {
    return undefined;
  }

  return (
    <div className={styles.librarySidebarFooter}>
      <Separator orientation="horizontal" />
      <div className={styles.sidebarFooterItem}>
        <AudioFilesServerControls />
      </div>
      <Separator orientation="horizontal" />
      <div className={styles.sidebarFooterItem}>
        <AudioAnalyzerStatus />
      </div>
      <Separator orientation="horizontal" />
      <div className={styles.sidebarFooterItem}>
        <div className="flex items-center justify-between">
          <span className="truncate text-body-sm text-text-muted">Total # tracks</span>
          <span className="truncate text-body-sm">{formatStatNumber(totalTrackCount)}</span>
        </div>
      </div>
    </div>
  );
});
LibrarySidebarFooter.displayName = "LibrarySidebarFooter";
