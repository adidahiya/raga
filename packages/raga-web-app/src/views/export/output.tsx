import { Button, FileInput, Spinner } from "@adahiya/raga-design-system";
import { useCallback, useRef, useState } from "react";
import { IoCheckmark, IoSave } from "react-icons/io5";

import { useOperationCallback } from "../../hooks";
import { appStore } from "../../store/appStore";

export function Output() {
  const libraryOutputFilepath = appStore.use.libraryOutputFilepath();
  const setLibraryOutputFilepath = appStore.use.setLibraryOutputFilepath();
  const writeModifiedLibrary = appStore.use.writeModifiedLibrary();
  const libraryWriteState = appStore.use.libraryWriteState();
  // isCompletingRef prevents overlapping export triggers without causing rerenders;
  // isExportComplete drives the UI state for showing the completion message.
  const isCompletingRef = useRef(false);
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
        yield* writeModifiedLibrary();
        setIsExportComplete(true);
      } finally {
        isCompletingRef.current = false;
      }
    },
    [writeModifiedLibrary],
  );

  const isBusy = libraryWriteState === "busy";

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
