import type { MusicLibraryPlist } from "@adahiya/raga-types";
import { format, parseISO } from "date-fns";
import { isString } from "radash";

import { appStore } from "../../store/appStore";

export default function LibraryLastModifiedText() {
  const library = appStore.use.library();
  const dateModified = getDateModified(library);

  if (library == null) {
    return <span>No library loaded</span>;
  }

  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-micro font-semibold uppercase tracking-label text-text-muted">
        Last modified
      </span>
      <span className="text-body-sm text-text-secondary tabular-nums">
        {format(dateModified, "MMM d, yyyy, p")}
      </span>
    </div>
  );
}

function getDateModified(library: MusicLibraryPlist | undefined) {
  if (library === undefined) {
    return new Date();
  }

  if (isString(library.Date)) {
    return parseISO(library.Date);
  }

  return library.Date;
}
