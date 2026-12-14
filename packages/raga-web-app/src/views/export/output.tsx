import { Button, FileInput, Spinner, toast } from "@adahiya/raga-design-system";
import { UtilityRpcChannel } from "@adahiya/raga-types";
import { call } from "effection";
import { useCallback, useRef, useState } from "react";
import { IoCheckmark, IoSave } from "react-icons/io5";

import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";

export function Output() {
  const libraryOutputFilepath = appStore.use.libraryOutputFilepath();
  const setLibraryOutputFilepath = appStore.use.setLibraryOutputFilepath();
  const writeModifiedLibrary = appStore.use.writeModifiedLibrary();
  const libraryWriteState = appStore.use.libraryWriteState();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const selectedPlaylistIdsForExport = appStore.use.selectedPlaylistIdsForExport();
  const hasNativeLibrary = nativeLibraryStatus === "ready" && Object.keys(tracksById).length > 0;
  // isCompletingRef prevents overlapping export triggers without causing rerenders;
  // isExportComplete drives the UI state for showing the completion message.
  const isCompletingRef = useRef(false);
  const [isNativeExporting, setIsNativeExporting] = useState(false);
  const [isExportComplete, setIsExportComplete] = useState(false);

  const handleOutputFileChange = useCallback(
    (file: File | null) => {
      if (file !== null) {
        const filePath = window.api.getFilePath(file);
        setLibraryOutputFilepath(filePath);
        setIsExportComplete(false);
      }
    },
    [setLibraryOutputFilepath],
  );
  const handleWriteModifiedLibrary = useOperationCallback(
    function* () {
      // prevent racing click interactions from toggling completion incorrectly
      if (isCompletingRef.current) {
        return;
      }
      isCompletingRef.current = true;
      setIsExportComplete(false);
      try {
        if (hasNativeLibrary) {
          if (!libraryOutputFilepath) {
            toast.error("Choose an output XML file location first.");
            return;
          }
          const api = window.api as {
            request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
          };
          if (typeof api.request === "function") {
            setIsNativeExporting(true);
            try {
              const numericIds = selectedPlaylistIdsForExport
                .map((id) => Number(id))
                .filter((n) => !Number.isNaN(n));
              yield* call(() =>
                api.request!(UtilityRpcChannel.LIBRARY_EXPORT_REKORDBOX_XML, {
                  outputFilepath: libraryOutputFilepath,
                  selectedPlaylistIds: numericIds.length > 0 ? numericIds : undefined,
                }),
              );
              setIsExportComplete(true);
              toast.success("Exported Rekordbox XML");
            } catch (err) {
              toast.error(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
            } finally {
              setIsNativeExporting(false);
            }
          }
          return;
        }
        yield* writeModifiedLibrary();
        setIsExportComplete(true);
      } finally {
        isCompletingRef.current = false;
      }
    },
    [hasNativeLibrary, libraryOutputFilepath, selectedPlaylistIdsForExport, writeModifiedLibrary],
  );

  const isBusy = libraryWriteState === "busy" || isNativeExporting;

  return (
    <>
      <FileInput
        label="Location of the Music.app/Rekordbox compatible XML file"
        placeholder={libraryOutputFilepath}
        fullWidth={true}
        onChange={handleOutputFileChange}
      />

      {isExportComplete ? (
        <Button variant="secondary" className="text-success" disabled={true}>
          <IoCheckmark size={16} />
          Export complete
        </Button>
      ) : (
        <Button onClick={handleWriteModifiedLibrary} disabled={isBusy}>
          {isBusy ? <Spinner size="xs" /> : <IoSave size={16} />}
          Export library for Rekordbox
        </Button>
      )}
    </>
  );
}
