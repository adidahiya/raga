import { Dialog, DialogContent, DialogHeader, DialogTitle, Kbd } from "@adahiya/raga-design-system";
import { useDisclosure, useHotkeys } from "@adahiya/raga-design-system/hooks";
import { Fragment, useCallback, useMemo } from "react";

import { useAppStore } from "../store/appStore";
import { getWorkspaceNavShortcuts, WORKSPACE_NAV_TABS } from "./chrome/workspaceNavigation";

/**
 * Global hotkeys modal dialog.
 * We have to build this ourselves since Mantine doesn't provide it out of the box.
 *
 * Also note that Mantine doesn't have key resolution like Blueprint does for punctuation
 * like '?', and shift+. doesn't work either, so we need to come up with a new hotkey.
 */
export default function GlobalHotkeysDialog() {
  const [opened, { open, toggle, close }] = useDisclosure(false);

  const handleJumpToLoadedTrackPlaylist = useCallback(() => {
    useAppStore.getState().jumpToSelectedTrackPlaylist();
  }, []);

  const hotkeys = useMemo<Parameters<typeof useHotkeys>[0]>(
    () => [
      ["mod+i", toggle],
      ["mod+l", handleJumpToLoadedTrackPlaylist],
    ],
    [toggle, handleJumpToLoadedTrackPlaylist],
  );

  useHotkeys(hotkeys);

  return (
    <Dialog
      open={opened}
      onOpenChange={(nextOpened: boolean) => {
        if (nextOpened) {
          open();
        } else {
          close();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Global hotkeys</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 items-center">
            <ShortcutKeys keys={["⌘", "i"]} />
            <span>Keyboard shortcuts</span>

            {getWorkspaceNavShortcuts(WORKSPACE_NAV_TABS).map(
              ({ tab, displayKeys, description }) => (
                <Fragment key={tab.value}>
                  <ShortcutKeys keys={displayKeys} />
                  <span>{description}</span>
                </Fragment>
              ),
            )}

            <ShortcutKeys keys={["⌘", "f"]} />
            <span>Find in track table</span>

            <ShortcutKeys keys={["⌘", "l"]} />
            <span>Jump to loaded track &amp; playlist</span>

            <ShortcutKeys keys={["⌘", "a"]} />
            <span>Select all tracks in table</span>

            <ShortcutKeys keys={["Shift", "A"]} />
            <span>Analyze selected tracks</span>

            <ShortcutKeys keys={["Shift", "G"]} />
            <span>Fetch genres for selected tracks</span>

            <ShortcutKeys keys={["Space"]} />
            <span>Play/pause</span>

            <ShortcutKeys keys={["←"]} />
            <span>Seek backward 10 seconds</span>

            <ShortcutKeys keys={["⌘", "←"]} />
            <span>Seek backward 30 seconds</span>

            <ShortcutKeys keys={["→"]} />
            <span>Seek forward 10 seconds</span>

            <ShortcutKeys keys={["⌘", "→"]} />
            <span>Seek forward 30 seconds</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutKeys({ keys }: { keys: string[] }) {
  return (
    <div className="flex items-center justify-end gap-2">
      {keys.map((k, idx) => (
        <span key={`${k}-${idx.toString()}`} className="inline-flex items-center gap-1">
          {idx > 0 && <span className="text-text-muted">+</span>}
          <Kbd>{k}</Kbd>
        </span>
      ))}
    </div>
  );
}
