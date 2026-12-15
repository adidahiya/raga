import { Checkbox, IconButton, Input } from "@adahiya/raga-design-system";
import classNames from "classnames";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import {
  IoChevronDown,
  IoChevronForward,
  IoClose,
  IoFolder,
  IoFolderOpen,
  IoMusicalNotes,
  IoSearch,
  IoSparklesOutline,
} from "react-icons/io5";

import { formatStatNumber } from "../../common/format";
import styles from "./exportView.module.scss";
import type { ExportPlaylistNode } from "./useExportData";

interface PlaylistTreeSelectorProps {
  nodes: ExportPlaylistNode[];
  selectedIdSet: Set<string>;
  onToggleNode: (node: ExportPlaylistNode) => void;
  searchPlaceholder?: string;
}

export function PlaylistTreeSelector({
  nodes,
  selectedIdSet,
  onToggleNode,
  searchPlaceholder = "Filter playlists or folders...",
}: PlaylistTreeSelectorProps) {
  const [query, setQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const filteredNodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return nodes;
    }

    const filterList = (items: ExportPlaylistNode[]): ExportPlaylistNode[] => {
      const result: ExportPlaylistNode[] = [];
      for (const item of items) {
        const nameMatches = item.name.toLowerCase().includes(q);
        if (item.isFolder) {
          const matchingChildren = filterList(item.children);
          if (nameMatches || matchingChildren.length > 0) {
            result.push({
              ...item,
              children: nameMatches ? item.children : matchingChildren,
            });
          }
        } else if (nameMatches) {
          result.push(item);
        }
      }
      return result;
    };

    return filterList(nodes);
  }, [nodes, query]);

  const renderNode = (node: ExportPlaylistNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsedIds.has(node.id) && query.trim().length === 0;
    const checkedCount = node.leafIds.filter((id) => selectedIdSet.has(id)).length;
    const isChecked = node.leafIds.length > 0 && checkedCount === node.leafIds.length;
    const isIndeterminate = checkedCount > 0 && checkedCount < node.leafIds.length;
    const isExcluded = !isChecked && !isIndeterminate;

    const handleRowKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onToggleNode(node);
      }
    };

    return (
      <div key={node.id}>
        <div
          role="button"
          tabIndex={0}
          aria-label={`Playlist ${node.name}`}
          onClick={() => {
            onToggleNode(node);
          }}
          onKeyDown={handleRowKeyDown}
          className={classNames(styles.treeRow, {
            [styles.treeRowNested]: depth > 0,
          })}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Checkbox
              checked={isIndeterminate ? "indeterminate" : isChecked}
              aria-label={`Include ${node.name} in export`}
              onClick={(event) => {
                event.stopPropagation();
              }}
              onCheckedChange={() => {
                onToggleNode(node);
              }}
            />

            {node.isFolder ? (
              <IconButton
                size="sm"
                variant="ghost"
                aria-label={isCollapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
                className="h-5 w-5"
                onClick={(event) => {
                  event.stopPropagation();
                  handleToggleCollapse(node.id);
                }}
              >
                {isCollapsed ? <IoChevronForward size={12} /> : <IoChevronDown size={12} />}
              </IconButton>
            ) : (
              <span className={styles.treeIconSpacer} />
            )}

            <span
              className={classNames("inline-flex shrink-0 items-center text-text-muted", {
                [styles.treeRowExcluded]: isExcluded,
              })}
            >
              {node.isFolder ? (
                isCollapsed ? (
                  <IoFolder size={13} />
                ) : (
                  <IoFolderOpen size={13} />
                )
              ) : node.isSmart ? (
                <IoSparklesOutline size={12} />
              ) : (
                <IoMusicalNotes size={12} />
              )}
            </span>

            <span
              className={classNames("truncate text-body-sm text-text-primary", {
                "font-semibold": node.isFolder,
                [styles.treeRowExcluded]: isExcluded,
              })}
            >
              {node.name}
            </span>
          </div>

          <span
            className={classNames("shrink-0 text-mono-sm tabular-nums text-text-muted", {
              [styles.treeRowExcluded]: isExcluded,
            })}
          >
            {node.isSmart && node.trackCount === 0 ? "Smart" : formatStatNumber(node.trackCount)}
          </span>
        </div>

        {node.isFolder && !isCollapsed && (
          <div className={styles.treeChildren}>
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={styles.treeWrapper}>
      <Input
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
        }}
        placeholder={searchPlaceholder}
        aria-label="Filter playlists or folders"
        leadingIcon={<IoSearch size={13} />}
        trailing={
          query ? (
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="Clear filter"
              className="h-5 w-5"
              onClick={() => {
                setQuery("");
              }}
            >
              <IoClose size={12} />
            </IconButton>
          ) : undefined
        }
      />

      <div className={styles.treeScroll}>
        {filteredNodes.length === 0 ? (
          <div className="py-8 text-center text-body-sm text-text-muted">
            No playlists match &ldquo;{query}&rdquo;
          </div>
        ) : (
          <div className={styles.treeList}>{filteredNodes.map((node) => renderNode(node, 0))}</div>
        )}
      </div>
    </div>
  );
}
