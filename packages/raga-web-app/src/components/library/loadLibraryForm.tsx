import { Button, FileInput, Separator } from "@adahiya/raga-design-system";
import classNames from "classnames";
import { useCallback, useRef } from "react";
import { useDropzone } from "react-dropzone";
import { IoClose, IoDocument } from "react-icons/io5";
import { Roarr as log } from "roarr";
import { useResizeObserver } from "usehooks-ts";

import { truncateFilePath } from "../../common/stringUtils";
import { appStore } from "../../store/appStore";
import styles from "./loadLibraryForm.module.scss";

export default function LoadLibraryForm() {
  const setLibraryInputFilepath = appStore.use.setLibraryInputFilepath();

  const handleFileChange = useCallback(
    (file: File | null) => {
      if (file !== null) {
        const filePath = window.api.getFilePath(file);
        setLibraryInputFilepath(filePath);
      }
    },
    [setLibraryInputFilepath],
  );

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      log.debug(`[client] accepted input library file: ${acceptedFiles[0].name}`);
      const filePath = window.api.getFilePath(acceptedFiles[0]);
      setLibraryInputFilepath(filePath);
    },
    [setLibraryInputFilepath],
  );
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: {
      "application/xml": [".xml"],
    },
    maxFiles: 1,
    onDrop,
  });

  const ref = useRef<HTMLDivElement>(null);
  const { width = 0 } = useResizeObserver({
    // @ts-expect-error - incompatible with stricter React 19 types, see https://github.com/juliencrn/usehooks-ts/issues/663
    ref,
    box: "border-box",
  });

  return (
    <div className="flex flex-col gap-2" ref={ref}>
      <FileInput
        className={styles.fileInput}
        placeholder="Select XML file"
        accept=".xml"
        fullWidth={true}
        onChange={handleFileChange}
      />
      <LabeledDivider label="or" />
      <div
        className={classNames(styles.dropzone, { [styles.active]: isDragActive })}
        {...getRootProps()}
      >
        <input {...getInputProps()} />
        {isDragActive ? <span>Drop XML file here...</span> : <span>Drag and drop XML file</span>}
      </div>
      <MaybeRecentlyUsedLibrariesSection formWidth={width} />
    </div>
  );
}

function LabeledDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2">
      <Separator orientation="horizontal" className="flex-1" />
      <span className="text-caption text-text-muted">{label}</span>
      <Separator orientation="horizontal" className="flex-1" />
    </div>
  );
}

function MaybeRecentlyUsedLibrariesSection({ formWidth }: { formWidth: number }) {
  const previouslyUsedLibaries = appStore.use.previouslyUsedLibraries();
  const setLibraryInputFilepath = appStore.use.setLibraryInputFilepath();
  const clearPreviouslyUsedLibraries = appStore.use.clearPreviouslyUsedLibraries();

  if (previouslyUsedLibaries.size === 0) {
    return null;
  }

  const maxFilePathLength = Math.floor((formWidth - 40) / 7);

  return (
    <>
      <LabeledDivider label="or" />
      <fieldset
        className={classNames(
          "rounded-md border border-border-default p-3",
          styles.recentLibrariesForm,
        )}
      >
        <legend className="px-1 text-caption font-medium text-text-muted">
          Use a recent library
        </legend>
        <div className="flex flex-col items-center gap-0">
          {Array.from(previouslyUsedLibaries).map(({ filePath }) => (
            <Button
              key={filePath}
              variant="ghost"
              size="sm"
              onClick={() => {
                setLibraryInputFilepath(filePath);
              }}
              title={filePath}
            >
              <IoDocument size={14} />
              {truncateFilePath(filePath, maxFilePathLength)}
            </Button>
          ))}
          <div className="mt-2">
            <Button
              size="sm"
              variant="ghost"
              className="text-danger hover:text-danger"
              onClick={clearPreviouslyUsedLibraries}
            >
              Clear all recent libraries
              <IoClose size={14} />
            </Button>
          </div>
        </div>
      </fieldset>
    </>
  );
}

export function LoadMockLibraryForm() {
  const setLibraryInputFilepath = appStore.use.setLibraryInputFilepath();

  const handleClick = useCallback(() => {
    setLibraryInputFilepath("/mock/library.xml");
  }, [setLibraryInputFilepath]);

  return (
    <div className="flex flex-col gap-2">
      <Button onClick={handleClick}>Load Mock Library</Button>
    </div>
  );
}
