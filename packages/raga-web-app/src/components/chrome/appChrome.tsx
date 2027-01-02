import { Separator } from "@adahiya/raga-design-system";
import classNames from "classnames";

import { useHasNativeLibrary } from "../../hooks/useHasNativeLibrary";
import { appStore } from "../../store/appStore";
import { CloudSyncStatusPill } from "../settings/cloudSyncSettingsSection";
import UserSettingsDropdown from "../settings/userSettingsDropdown";
import styles from "./appChrome.module.scss";
import LibraryControls from "./libraryControls";
import WorkspaceModeControl from "./workspaceModeControl";

export default function AppChrome() {
  const isLegacyLoaded = appStore.use.libraryLoadingState() === "loaded";
  const hasNativeLibrary = useHasNativeLibrary();
  const isLibraryLoaded = hasNativeLibrary || isLegacyLoaded;
  const isMacOS = window.api.platform === "darwin";
  const isWindows = window.api.platform === "win32";
  // use left padding on macOS to account for window traffic light buttons
  const leftPadding = isMacOS ? 75 : undefined;
  // use right padding on Windows to account for window buttons
  const rightPadding = isWindows ? 100 : undefined;

  return (
    <div
      style={{ paddingLeft: leftPadding, paddingRight: rightPadding }}
      className={classNames(
        "flex flex-nowrap items-center justify-between",
        styles.appChromeDraggable,
        styles.appChrome,
      )}
    >
      <div
        className={classNames(
          "flex flex-nowrap items-center gap-3 px-2 py-1",
          styles.appChromeGroup,
        )}
      >
        {isLibraryLoaded && <WorkspaceModeControl />}
      </div>
      <div className={classNames("flex items-center gap-2 px-2 py-1", styles.appChromeGroup)}>
        <CloudSyncStatusPill />
        <LibraryControls />
        <Separator orientation="vertical" className="h-4" />
        <UserSettingsDropdown />
      </div>
    </div>
  );
}
