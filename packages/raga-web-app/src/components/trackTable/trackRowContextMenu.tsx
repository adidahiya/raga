import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@adahiya/raga-design-system";
import { ClientEventChannel, type TrackDefinition } from "@adahiya/raga-types";
import { useCallback } from "react";
import { IoFolderOpen } from "react-icons/io5";
import { Roarr as log } from "roarr";

import { appStore } from "../../store/appStore";
import styles from "./trackRowContextMenu.module.scss";

export default function TrackRowContextMenu({
  track,
  close,
}: {
  track: TrackDefinition | undefined;
  close: () => void;
}) {
  const libraryPlaylists = appStore.use.libraryPlaylists();
  const libraryPlaylistsContainingTrack = appStore.use.libraryPlaylistsContainingTrack();
  const selectedPlaylistId = appStore.use.selectedPlaylistId();

  const handleOpenFile = () => {
    if (track === undefined) {
      close();
      return;
    }

    const filepath = decodeURIComponent(track.Location.replace("file://", ""));
    log.debug(`[client] Opening file at path: '${filepath}'`);
    window.api.send(ClientEventChannel.OPEN_FILE_LOCATION, { filepath });
    close();
  };

  if (track === undefined || libraryPlaylists === undefined) {
    return undefined;
  }

  const playlistsContainingThisTrack = libraryPlaylistsContainingTrack[track["Track ID"]];
  const showInPlaylistItems =
    playlistsContainingThisTrack === undefined ||
    playlistsContainingThisTrack.size === 0 ? undefined : (
      <>
        <ContextMenuSeparator />
        <ContextMenuLabel className={`${styles.trackName} truncate`}>
          Show in playlist
        </ContextMenuLabel>
        <div className={`${styles.playlistLinksMenuSection} flex items-center`}>
          <div className="flex flex-col gap-0">
            {/* TODO: nest playlists according to depth */}
            {[...playlistsContainingThisTrack]
              .filter((playlistID) => playlistID !== selectedPlaylistId)
              .map((playlistID) => (
                <ShowTrackInPlaylistMenuItem
                  key={playlistID}
                  playlistID={playlistID}
                  close={close}
                />
              ))}
          </div>
        </div>
      </>
    );

  return (
    <div className="flex flex-col gap-0">
      <ContextMenuLabel className={`${styles.trackName} truncate`}>
        <em>{track.Artist}</em>
        {"  "}&ndash;{"  "}
        <em>{track.Name}</em>
      </ContextMenuLabel>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={handleOpenFile} className="justify-start">
        <span className="inline-flex items-center gap-2">
          <IoFolderOpen />
          Reveal in Finder
        </span>
      </ContextMenuItem>
      {showInPlaylistItems}
    </div>
  );
}

interface ShowTrackInPlaylistMenuItemProps {
  playlistID: string;
  close: () => void;
}

function ShowTrackInPlaylistMenuItem({ playlistID, close }: ShowTrackInPlaylistMenuItemProps) {
  const libraryPlaylists = appStore.use.libraryPlaylists();
  const setSelectedPlaylistId = appStore.use.setSelectedPlaylistId();

  const playlist = libraryPlaylists![playlistID];

  const handleSelect = useCallback(() => {
    setSelectedPlaylistId(playlistID);
    close();
    // TODO: consider selecting this track in the newly selected playlist?
  }, [playlistID, setSelectedPlaylistId, close]);

  return (
    <ContextMenuItem onSelect={handleSelect} className={styles.playlistLinkListItem}>
      {playlist?.Name}
    </ContextMenuItem>
  );
}
