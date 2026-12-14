import { Button, Progress } from "@adahiya/raga-design-system";
import classNames from "classnames";
import { useState } from "react";
import { IoMusicalNotes, IoWarning } from "react-icons/io5";

import { useTaskEffect } from "../../hooks";
import { appStore } from "../../store/appStore";
import EmptyState from "../common/emptyState";
import { ImportSwinsianXmlModal } from "../import/importSwinsianXmlModal";
import styles from "./libraryLoader.module.scss";
import LoadLibraryForm, { LoadMockLibraryForm } from "./loadLibraryForm";

export default function LibraryLoader(props: { children: React.ReactNode }) {
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const libraryState = appStore.use.libraryLoadingState();
  const loadLibrary = appStore.use.loadSwinsianLibrary();
  const useMockData = appStore.use.useMockData();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const hasNativeLibrary =
    !useMockData && nativeLibraryStatus === "ready" && Object.keys(tracksById).length > 0;
  const isNativeBooting =
    !useMockData && (nativeLibraryStatus === "idle" || nativeLibraryStatus === "loading");

  useTaskEffect(
    function* () {
      // Do not dual-load the legacy Swinsian XML library when the native SQLite store is active
      // or still completing its initial snapshot sync.
      if (hasNativeLibrary || isNativeBooting) {
        return;
      }
      if (libraryInputFilepath !== undefined) {
        yield* loadLibrary({ filepath: libraryInputFilepath });
      }
    },
    [hasNativeLibrary, isNativeBooting, libraryInputFilepath, loadLibrary],
  );

  return (
    <div className={classNames("flex flex-col gap-0 px-[5px]", styles.container)}>
      {hasNativeLibrary ? (
        <div className={styles.libraryLoaded}>{props.children}</div>
      ) : libraryState === "none" ? (
        <EmptyState
          className={styles.emptyState}
          title="Select a Swinsian library"
          icon={<IoMusicalNotes size={48} />}
        >
          <div className="flex flex-col items-center gap-3">
            <Button
              variant="primary"
              onClick={() => {
                setIsImportModalOpen(true);
              }}
            >
              Import Swinsian XML (Native Library)
            </Button>
            {useMockData ? <LoadMockLibraryForm /> : <LoadLibraryForm />}
          </div>
          <ImportSwinsianXmlModal
            open={isImportModalOpen}
            onClose={() => {
              setIsImportModalOpen(false);
            }}
          />
        </EmptyState>
      ) : libraryState === "loading" ? (
        <EmptyState
          className={styles.emptyState}
          title="Loading Swinsian library..."
          icon={<IoMusicalNotes size={48} />}
        >
          <Progress size="sm" color="accent" animated={true} value={100} className="w-64" />
        </EmptyState>
      ) : libraryState === "error" ? (
        <EmptyState
          className={styles.emptyState}
          title="Error loading Swinsian library"
          icon={<IoWarning size={48} />}
        />
      ) : (
        <div className={styles.libraryLoaded}>{props.children}</div>
      )}
    </div>
  );
}
