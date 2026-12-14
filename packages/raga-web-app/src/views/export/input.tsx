import { Badge, Button } from "@adahiya/raga-design-system";
import { IoCheckmark } from "react-icons/io5";
import { useBoolean } from "usehooks-ts";

import { formatStatNumber } from "../../common/format";
import LoadLibraryForm from "../../components/library/loadLibraryForm";
import { appStore } from "../../store/appStore";

export function Input() {
  const libraryInputFilepath = appStore.use.libraryInputFilepath();
  const nativeLibraryStatus = appStore.use.nativeLibraryStatus();
  const tracksById = appStore.use.tracksById();
  const playlistsById = appStore.use.playlistsById();
  const { value: isSelectingNewLibrary, setTrue: setIsSelectingNewLibrary } = useBoolean(false);

  const trackCount = Object.keys(tracksById).length;
  const playlistCount = Object.keys(playlistsById).length;
  const hasNativeLibrary = nativeLibraryStatus === "ready" && (trackCount > 0 || playlistCount > 0);

  if (hasNativeLibrary) {
    return (
      <>
        <div>
          <Badge variant="neutral" className="text-success border-success/30 bg-success/10">
            <IoCheckmark />
            Native Library
          </Badge>
        </div>
        <span className="text-body-sm text-text-secondary">
          {formatStatNumber(trackCount)} tracks &middot; {formatStatNumber(playlistCount)} playlists
        </span>
      </>
    );
  }

  if (isSelectingNewLibrary) {
    return <LoadLibraryForm />;
  }

  return (
    <>
      <div>
        <Badge variant="neutral" className="text-success border-success/30 bg-success/10">
          <IoCheckmark />
          Loaded
        </Badge>
      </div>
      <span className="text-body-sm break-all text-text-secondary">{libraryInputFilepath}</span>
      <Button onClick={setIsSelectingNewLibrary}>Select new library</Button>
    </>
  );
}
