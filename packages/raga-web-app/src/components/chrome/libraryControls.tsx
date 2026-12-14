import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toast,
} from "@adahiya/raga-design-system";
import { useCallback, useRef, useState } from "react";
import {
  IoArrowRedo,
  IoCheckmark,
  IoChevronDown,
  IoCloudDownloadOutline,
  IoFolder,
  IoRefresh,
  IoSave,
  IoWarning,
} from "react-icons/io5";

import { formatStatNumber } from "../../common/format";
import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";
import NotificationMessage from "../common/NotificationMessage";
import { ImportSwinsianXmlModal } from "../import/importSwinsianXmlModal";
import LibraryLastModifiedText from "./libraryLastModifiedText";

export default function LibraryControls() {
  const isLegacyLoaded = appStore.use.libraryLoadingState() !== "none";
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const loadNativeSnapshot = appStore.use.loadNativeSnapshot();
  const trackCount = Object.keys(tracksById).length;
  const playlistCount = Object.keys(playlistsById).length;
  const hasNativeLibrary = nativeLibraryStatus === "ready" && (trackCount > 0 || playlistCount > 0);
  const isLibraryLoaded = hasNativeLibrary || isLegacyLoaded;
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const libraryWriteState = appStore.use.libraryWriteState();

  const loadLibrary = appStore.use.loadSwinsianLibrary();
  const unloadSwinsianLibrary = appStore.use.unloadSwinsianLibrary();

  const handleLoad = useOperationCallback(
    function* () {
      if (libraryInputFilepath === undefined) {
        return;
      }
      yield* loadLibrary({ filepath: libraryInputFilepath });
    },
    [libraryInputFilepath, loadLibrary],
  );

  const confirmedLoadFromDisk = useOperationCallback(function* () {
    if (libraryInputFilepath === undefined) {
      return;
    }
    yield* loadLibrary({ filepath: libraryInputFilepath, reloadFromDisk: true });
  });

  const notificationId = useRef<string | number | undefined>(undefined);

  const handleLoadFromDisk = useCallback(() => {
    if (libraryInputFilepath === undefined) {
      return;
    }

    if (libraryWriteState === "ready") {
      if (notificationId.current != null) {
        toast.dismiss(notificationId.current);
      }
      notificationId.current = toast.warning("Unsaved changes", {
        description: (
          <NotificationMessage
            message="There are changes which have not been written to disk."
            action={{
              icon: <IoCheckmark size={16} />,
              text: "Confirm reload",
              onClick: () => {
                if (notificationId.current != null) {
                  toast.dismiss(notificationId.current);
                }
                confirmedLoadFromDisk();
              },
              variant: "warm",
            }}
          />
        ),
        duration: Infinity,
      });
      return;
    }

    confirmedLoadFromDisk();
  }, [confirmedLoadFromDisk, libraryInputFilepath, libraryWriteState]);

  const handleSelectNewLibrary = useCallback(() => {
    if (libraryWriteState === "ready") {
      if (notificationId.current != null) {
        toast.dismiss(notificationId.current);
      }
      notificationId.current = toast.warning("Unsaved changes", {
        description: (
          <NotificationMessage
            message="There are changes which have not been written to disk, are you sure you want to unload this library?"
            action={{
              icon: <IoCheckmark size={16} />,
              text: "Confirm unload",
              onClick: () => {
                if (notificationId.current != null) {
                  toast.dismiss(notificationId.current);
                }
                unloadSwinsianLibrary();
              },
              variant: "warm",
            }}
          />
        ),
        duration: Infinity,
      });
      return;
    }

    unloadSwinsianLibrary();
  }, [libraryWriteState, unloadSwinsianLibrary]);

  return (
    <div className="flex items-center gap-2">
      <span className="text-body-sm text-text-secondary">Library</span>
      <div className="flex items-center gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className={isLibraryLoaded ? "text-success" : "text-info"}
            >
              {isLibraryLoaded ? <IoCheckmark size={14} /> : <IoWarning size={14} />}
              {isLibraryLoaded ? "Loaded" : "Not loaded"}
              <IoChevronDown size={14} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent sideOffset={10} align="end">
            {hasNativeLibrary ? (
              <>
                <DropdownMenuLabel className="py-1.5 font-normal normal-case tracking-normal text-text-muted">
                  {formatStatNumber(trackCount)} tracks &middot; {formatStatNumber(playlistCount)}{" "}
                  playlists
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    void loadNativeSnapshot();
                  }}
                >
                  <IoRefresh size={14} />
                  Refresh library
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setIsImportModalOpen(true);
                  }}
                >
                  <IoCloudDownloadOutline size={14} />
                  Import Swinsian XML…
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuLabel className="py-1.5 font-normal normal-case tracking-normal text-text-muted">
                  <LibraryLastModifiedText />
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleLoad}>
                  <IoArrowRedo size={14} />
                  {`${isLibraryLoaded ? "Reload" : "Load"} library`}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleLoadFromDisk}>
                  <IoSave size={14} />
                  Reload from disk
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleSelectNewLibrary}>
                  <IoFolder size={14} />
                  Select new library…
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ImportSwinsianXmlModal
        open={isImportModalOpen}
        onClose={() => {
          setIsImportModalOpen(false);
        }}
      />
    </div>
  );
}
