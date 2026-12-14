import { ServerEventChannel } from "@adahiya/raga-types";

import type { NativeLibraryStore } from "../db/libraryStore.js";
import type { PushEventEmitter } from "../rpcRouter.js";
import { getFormatSwapCandidates } from "../swaps/formatSwapService.js";
import {
  getDiscoveryMatchCandidates,
  summarizeDiscoveryMatchCandidates,
} from "./discoveryMatcher.js";

/**
 * Shared post-library-change helper called from `appServer.ts` (`onReconcileComplete`)
 * and `rpcRouter.ts` (manual folder add/rescan, Format Swap apply, and Inspector tag edits).
 * Emits both Format Swap and Discovery match candidate count updates.
 */
export function emitPostLibraryChangeCandidates(
  store: NativeLibraryStore,
  emitPush: PushEventEmitter,
): void {
  emitPush(ServerEventChannel.FORMAT_SWAP_CANDIDATES_UPDATED, {
    count: getFormatSwapCandidates(store).length,
  });

  const discoveryCandidates = getDiscoveryMatchCandidates(store);
  emitPush(
    ServerEventChannel.DISCOVERY_MATCH_CANDIDATES_UPDATED,
    summarizeDiscoveryMatchCandidates(discoveryCandidates),
  );
}
