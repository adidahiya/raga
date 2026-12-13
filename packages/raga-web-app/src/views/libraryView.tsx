import { Card, Separator } from "@adahiya/raga-design-system";
import classNames from "classnames";
import { memo, useCallback } from "react";
import { IoList } from "react-icons/io5";
import { Panel, PanelGroup } from "react-resizable-panels";

import { formatStatNumber } from "../common/format";
import { AudioPlayer } from "../components/audioPlayer/audioPlayer";
import { AudioPlayerControls } from "../components/audioPlayer/audioPlayerControls";
import { AudioPlayerNowPlaying } from "../components/audioPlayer/audioPlayerNowPlaying";
import { ResizeHandle } from "../components/common";
import EmptyState from "../components/common/emptyState";
import AudioAnalyzerStatus from "../components/library/audioAnalyzerStatus";
import AudioFilesServerControls from "../components/library/audioFilesServerControls";
import PlaylistTable from "../components/playlistTable/playlistTable";
import TrackTable from "../components/trackTable/trackTable";
import { useMasterPlaylist } from "../hooks";
import { appStore } from "../store/appStore";
import styles from "./libraryView.module.scss";

export default function LibraryView() {
  const setSelectedPlaylistId = appStore.use.setSelectedPlaylistId();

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
        <PanelGroup direction="horizontal">
          <Panel className={styles.librarySidebar} defaultSize={20} minSize={20} maxSize={40}>
            <PlaylistTable
              selectionMode="single"
              onSelect={handlePlaylistSelect}
              className="pb-[87px]"
            />
            <LibrarySidebarFooter />
          </Panel>
          <ResizeHandle />
          <Panel minSize={30}>
            <LibraryTrackTablePanel />
          </Panel>
        </PanelGroup>
      </div>
    </Card>
  );
}
LibraryView.displayName = "LibraryView";

const LibraryAudioPlayerHeader = memo(function LibraryAudioPlayerHeader() {
  const getSelectedTrackDef = appStore.use.getSelectedTrackDef();
  const selectedTrack = getSelectedTrackDef();

  return (
    <div className="flex items-center justify-between p-[5px]">
      {selectedTrack === undefined ? null : <AudioPlayerNowPlaying selectedTrack={selectedTrack} />}
      <AudioPlayerControls />
    </div>
  );
});
LibraryAudioPlayerHeader.displayName = "LibraryAudioPlayerHeader";

const LibraryTrackTablePanel = memo(function LibraryTrackTablePanel() {
  const selectedPlaylistId = appStore.use.selectedPlaylistId();

  if (selectedPlaylistId === undefined) {
    return (
      <EmptyState
        className={styles.emptyState}
        title="Playlist tracks"
        description="Select a playlist to view tracks"
        icon={<IoList size={48} />}
      />
    );
  }

  return <TrackTable playlistId={selectedPlaylistId} />;
});
LibraryTrackTablePanel.displayName = "LibraryTrackTablePanel";

const LibrarySidebarFooter = memo(function LibrarySidebarFooter() {
  const masterPlaylist = useMasterPlaylist();

  if (masterPlaylist === undefined) {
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
          <span className="truncate text-body-sm">
            {formatStatNumber(masterPlaylist["Playlist Items"].length)}
          </span>
        </div>
      </div>
    </div>
  );
});
LibrarySidebarFooter.displayName = "LibrarySidebarFooter";
