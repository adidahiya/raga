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
import { useCallback, useRef } from "react";
import {
  IoArrowRedo,
  IoCheckmark,
  IoChevronDown,
  IoFolder,
  IoSave,
  IoWarning,
} from "react-icons/io5";

import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";
import NotificationMessage from "../common/NotificationMessage";
import LibraryLastModifiedText from "./libraryLastModifiedText";

export default function LibraryControls() {
  const isLibraryLoaded = appStore.use.libraryLoadingState() !== "none";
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
              onClick: confirmedLoadFromDisk,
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
              onClick: unloadSwinsianLibrary,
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
      <span className="text-body-sm">Library</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            <span className="inline-flex items-center gap-2">
              {isLibraryLoaded ? <IoCheckmark size={14} /> : <IoWarning size={14} />}
              {isLibraryLoaded ? "Loaded" : "Not loaded"}
              <IoChevronDown size={14} />
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>
            <LibraryLastModifiedText />
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleLoad}>
            <IoArrowRedo size={14} />
            {`${isLibraryLoaded ? "Reload" : "Load"} library`}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleLoadFromDisk}>
            <IoSave size={14} />
            Reload from disk
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleSelectNewLibrary}>
            <IoFolder size={14} />
            Select new library…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
