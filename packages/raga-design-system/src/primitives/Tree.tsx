import { ChevronRight } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/cn";

export interface TreeNodeData {
  value: string;
  label: React.ReactNode;
  nodeProps?: Record<string, unknown>;
  children?: TreeNodeData[];
}

export type CheckedNodeStatus = "checked" | "unchecked" | "indeterminate";

export interface UseTreeInput {
  initialExpandedState?: Record<string, boolean>;
  initialSelectedState?: string[];
  initialCheckedState?: string[];
  /** Allow more than one selected node (default true). */
  multiple?: boolean;
  onNodeExpand?: (value: string) => void;
  onNodeCollapse?: (value: string) => void;
}

export interface UseTreeReturnType {
  multiple: boolean;
  expandedState: Record<string, boolean>;
  selectedState: string[];
  checkedState: string[];
  anchorNode: string | null;
  hoveredNode: string | null;

  expand: (value: string) => void;
  collapse: (value: string) => void;
  toggleExpanded: (value: string) => void;
  expandAllNodes: () => void;
  collapseAllNodes: () => void;
  setExpandedState: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;

  select: (value: string) => void;
  deselect: (value: string) => void;
  toggleSelected: (value: string) => void;
  clearSelected: () => void;
  setSelectedState: React.Dispatch<React.SetStateAction<string[]>>;
  setHoveredNode: React.Dispatch<React.SetStateAction<string | null>>;

  checkNode: (value: string) => void;
  uncheckNode: (value: string) => void;
  checkAllNodes: () => void;
  uncheckAllNodes: () => void;
  isNodeChecked: (value: string) => boolean;
  isNodeIndeterminate: (value: string) => boolean;
  setCheckedState: React.Dispatch<React.SetStateAction<string[]>>;
  getCheckedNodes: () => TreeNodeData[];

  initialize: (data: TreeNodeData[]) => void;
}

function flattenValues(nodes: TreeNodeData[]): string[] {
  const out: string[] = [];
  const walk = (list: TreeNodeData[]) => {
    for (const n of list) {
      out.push(n.value);
      if (n.children && n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

function flattenLeafValues(nodes: TreeNodeData[]): string[] {
  const out: string[] = [];
  const walk = (list: TreeNodeData[]) => {
    for (const n of list) {
      const children = n.children;
      if (children && children.length > 0) walk(children);
      else out.push(n.value);
    }
  };
  walk(nodes);
  return out;
}

function collectCheckedNodes(
  nodes: TreeNodeData[],
  checked: Set<string>,
  out: TreeNodeData[],
): void {
  for (const node of nodes) {
    const children = node.children;
    if (children && children.length > 0) {
      collectCheckedNodes(children, checked, out);
    } else if (checked.has(node.value)) {
      out.push(node);
    }
  }
}

function findNode(nodes: TreeNodeData[], value: string): TreeNodeData | null {
  for (const n of nodes) {
    if (n.value === value) return n;
    if (n.children) {
      const found = findNode(n.children, value);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Build an expanded-state map from a list of node value-paths, mirroring the
 * Mantine `getTreeExpandedState` helper. Pass `"*"` to expand everything.
 */
export function getTreeExpandedState(
  data: TreeNodeData[],
  values: string[] | "*",
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  if (values === "*") {
    for (const v of flattenValues(data)) result[v] = true;
    return result;
  }
  for (const v of values) result[v] = true;
  return result;
}

export function useTree({
  initialExpandedState = {},
  initialSelectedState = [],
  initialCheckedState = [],
  multiple = false,
  onNodeExpand,
  onNodeCollapse,
}: UseTreeInput = {}): UseTreeReturnType {
  const [expandedState, setExpandedState] = React.useState(initialExpandedState);
  const [selectedState, setSelectedState] = React.useState(initialSelectedState);
  const [checkedState, setCheckedState] = React.useState(initialCheckedState);
  const [anchorNode, setAnchorNode] = React.useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = React.useState<string | null>(null);
  const dataRef = React.useRef<TreeNodeData[]>([]);

  const initialize = React.useCallback((data: TreeNodeData[]) => {
    dataRef.current = data;
  }, []);

  const expand = React.useCallback(
    (value: string) => {
      setExpandedState((prev) => (prev[value] ? prev : { ...prev, [value]: true }));
      onNodeExpand?.(value);
    },
    [onNodeExpand],
  );

  const collapse = React.useCallback(
    (value: string) => {
      setExpandedState((prev) => (!prev[value] ? prev : { ...prev, [value]: false }));
      onNodeCollapse?.(value);
    },
    [onNodeCollapse],
  );

  const toggleExpanded = React.useCallback(
    (value: string) => {
      setExpandedState((prev) => {
        const next = { ...prev, [value]: !(prev[value] ?? false) };
        if (next[value]) onNodeExpand?.(value);
        else onNodeCollapse?.(value);
        return next;
      });
    },
    [onNodeExpand, onNodeCollapse],
  );

  const expandAllNodes = React.useCallback(() => {
    setExpandedState(getTreeExpandedState(dataRef.current, "*"));
  }, []);

  const collapseAllNodes = React.useCallback(() => {
    setExpandedState({});
  }, []);

  const select = React.useCallback(
    (value: string) => {
      setSelectedState((prev) => {
        if (!multiple) {
          return prev.length === 1 && prev[0] === value ? prev : [value];
        }
        return prev.includes(value) ? prev : [...prev, value];
      });
      setAnchorNode(value);
    },
    [multiple],
  );

  const deselect = React.useCallback((value: string) => {
    setSelectedState((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : prev));
  }, []);

  const toggleSelected = React.useCallback(
    (value: string) => {
      setSelectedState((prev) => {
        if (prev.includes(value)) return prev.filter((v) => v !== value);
        if (!multiple) return [value];
        return [...prev, value];
      });
      setAnchorNode(value);
    },
    [multiple],
  );

  const clearSelected = React.useCallback(() => {
    setSelectedState((prev) => (prev.length === 0 ? prev : []));
  }, []);

  const checkNode = React.useCallback((value: string) => {
    setCheckedState((prev) => {
      const node = findNode(dataRef.current, value);
      if (!node) return prev.includes(value) ? prev : [...prev, value];
      const leaves = flattenLeafValues([node]);
      const valuesToCheck = leaves.length > 0 ? leaves : [node.value];
      const next = new Set(prev);
      for (const v of valuesToCheck) next.add(v);
      return Array.from(next);
    });
  }, []);

  const uncheckNode = React.useCallback((value: string) => {
    setCheckedState((prev) => {
      const node = findNode(dataRef.current, value);
      if (!node) return prev.filter((v) => v !== value);
      const leaves = flattenLeafValues([node]);
      const valuesToRemove = new Set(leaves.length > 0 ? leaves : [node.value]);
      return prev.filter((v) => !valuesToRemove.has(v));
    });
  }, []);

  const checkAllNodes = React.useCallback(() => {
    setCheckedState(flattenLeafValues(dataRef.current));
  }, []);

  const uncheckAllNodes = React.useCallback(() => {
    setCheckedState([]);
  }, []);

  const isNodeChecked = React.useCallback(
    (value: string): boolean => {
      const checkedSet = new Set(checkedState);
      const node = findNode(dataRef.current, value);
      if (!node) return checkedSet.has(value);
      const leaves = flattenLeafValues([node]);
      if (leaves.length === 0) return checkedSet.has(value);
      return leaves.every((v) => checkedSet.has(v));
    },
    [checkedState],
  );

  const isNodeIndeterminate = React.useCallback(
    (value: string): boolean => {
      const checkedSet = new Set(checkedState);
      const node = findNode(dataRef.current, value);
      if (!node?.children || node.children.length === 0) return false;
      const leaves = flattenLeafValues([node]);
      let matched = 0;
      for (const v of leaves) {
        if (checkedSet.has(v)) matched++;
      }
      return matched > 0 && matched < leaves.length;
    },
    [checkedState],
  );

  const getCheckedNodes = React.useCallback((): TreeNodeData[] => {
    const out: TreeNodeData[] = [];
    collectCheckedNodes(dataRef.current, new Set(checkedState), out);
    return out;
  }, [checkedState]);

  return {
    multiple,
    expandedState,
    selectedState,
    checkedState,
    anchorNode,
    hoveredNode,
    expand,
    collapse,
    toggleExpanded,
    expandAllNodes,
    collapseAllNodes,
    setExpandedState,
    select,
    deselect,
    toggleSelected,
    clearSelected,
    setSelectedState,
    setHoveredNode,
    checkNode,
    uncheckNode,
    checkAllNodes,
    uncheckAllNodes,
    isNodeChecked,
    isNodeIndeterminate,
    setCheckedState,
    getCheckedNodes,
    initialize,
  };
}

export interface RenderTreeNodePayload {
  node: TreeNodeData;
  depth: number;
  expanded: boolean;
  hasChildren: boolean;
  selected: boolean;
  checked: boolean;
  indeterminate: boolean;
  level: number;
  /**
   * Spread onto the row element to wire up click + keyboard + roving focus
   * (tabIndex/onKeyDown/onFocus). Required for built-in keyboard navigation.
   */
  elementProps: TreeRowElementProps;
  tree: UseTreeReturnType;
}

export interface TreeRowElementProps {
  className: string;
  style: React.CSSProperties;
  tabIndex: number;
  role: "treeitem";
  "aria-level": number;
  "aria-expanded": boolean | undefined;
  "aria-selected": boolean | undefined;
  "data-selected": boolean | undefined;
  "data-value": string;
  onClick: (event: React.MouseEvent) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onFocus: (event: React.FocusEvent) => void;
}

export interface TreeProps extends Omit<React.HTMLAttributes<HTMLUListElement>, "children"> {
  data: TreeNodeData[];
  tree: UseTreeReturnType;
  renderNode?: (payload: RenderTreeNodePayload) => React.ReactNode;
  /** Click on a row toggles expansion. Defaults to true. */
  expandOnClick?: boolean;
  /** Click on a row toggles selection. Defaults to false. */
  selectOnClick?: boolean;
  /** Indent in pixels per level. Defaults to 16. */
  levelOffset?: number;
}

interface VisibleNode {
  node: TreeNodeData;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
}

function buildVisibleList(
  nodes: TreeNodeData[],
  expandedState: Record<string, boolean>,
  depth: number,
  out: VisibleNode[],
): void {
  for (const node of nodes) {
    const hasChildren = (node.children?.length ?? 0) > 0;
    const expanded = expandedState[node.value] ?? false;
    out.push({ node, depth, hasChildren, expanded });
    if (hasChildren && expanded) {
      buildVisibleList(node.children ?? [], expandedState, depth + 1, out);
    }
  }
}

function findParentValue(
  nodes: TreeNodeData[],
  target: string,
  parent: string | null,
): string | null {
  for (const node of nodes) {
    if (node.value === target) return parent;
    if (node.children) {
      const result = findParentValue(node.children, target, node.value);
      if (result !== null) return result;
    }
  }
  return null;
}

const defaultRenderNode = ({
  node,
  expanded,
  hasChildren,
  elementProps,
  tree,
}: RenderTreeNodePayload): React.ReactNode => (
  <div {...elementProps}>
    {hasChildren ? (
      <span
        aria-hidden
        className="inline-flex h-icon-lg w-icon-lg items-center justify-center text-text-muted"
        onClick={(event) => {
          event.stopPropagation();
          tree.toggleExpanded(node.value);
        }}
      >
        <ChevronRight
          className={cn("h-icon-md w-icon-md transition-transform", expanded && "rotate-90")}
        />
      </span>
    ) : (
      <span className="inline-block h-icon-lg w-icon-lg" />
    )}
    <span className="truncate">{node.label}</span>
  </div>
);

interface NodeCheckStatus {
  checked: boolean;
  indeterminate: boolean;
}

const UNCHECKED_STATUS: NodeCheckStatus = { checked: false, indeterminate: false };

function computeCheckStatusMap(
  nodes: TreeNodeData[],
  checkedValues: ReadonlySet<string>,
): Map<string, NodeCheckStatus> {
  const statusMap = new Map<string, NodeCheckStatus>();

  function walk(node: TreeNodeData): { totalLeaves: number; checkedLeaves: number } {
    const children = node.children;
    if (!children || children.length === 0) {
      const isChecked = checkedValues.has(node.value);
      statusMap.set(node.value, { checked: isChecked, indeterminate: false });
      return { totalLeaves: 1, checkedLeaves: isChecked ? 1 : 0 };
    }

    let totalLeaves = 0;
    let checkedLeaves = 0;
    for (const child of children) {
      const childCounts = walk(child);
      totalLeaves += childCounts.totalLeaves;
      checkedLeaves += childCounts.checkedLeaves;
    }

    const checked = totalLeaves > 0 && checkedLeaves === totalLeaves;
    const indeterminate = checkedLeaves > 0 && checkedLeaves < totalLeaves;
    statusMap.set(node.value, { checked, indeterminate });
    return { totalLeaves, checkedLeaves };
  }

  for (const root of nodes) {
    walk(root);
  }
  return statusMap;
}

interface TreeRowProps {
  node: TreeNodeData;
  depth: number;
  expanded: boolean;
  hasChildren: boolean;
  selected: boolean;
  checked: boolean;
  indeterminate: boolean;
  isRoving: boolean;
  selectOnClick: boolean;
  renderNode: (payload: RenderTreeNodePayload) => React.ReactNode;
  onRowClick: (event: React.MouseEvent, value: string, hasChildren: boolean) => void;
  onRowKeyDown: (event: React.KeyboardEvent, value: string) => void;
  onRowFocus: (value: string) => void;
  tree: UseTreeReturnType;
}

function areTreeRowPropsEqual(prev: TreeRowProps, next: TreeRowProps): boolean {
  // `tree` is excluded because its state slices are already decomposed into
  // primitive boolean props (`expanded`, `selected`, `checked`, `indeterminate`)
  // and its action methods are stable callbacks.
  return (
    prev.node === next.node &&
    prev.depth === next.depth &&
    prev.expanded === next.expanded &&
    prev.hasChildren === next.hasChildren &&
    prev.selected === next.selected &&
    prev.checked === next.checked &&
    prev.indeterminate === next.indeterminate &&
    prev.isRoving === next.isRoving &&
    prev.selectOnClick === next.selectOnClick &&
    prev.renderNode === next.renderNode &&
    prev.onRowClick === next.onRowClick &&
    prev.onRowKeyDown === next.onRowKeyDown &&
    prev.onRowFocus === next.onRowFocus
  );
}

const TreeRow = React.memo(function TreeRow({
  node,
  depth,
  expanded,
  hasChildren,
  selected,
  checked,
  indeterminate,
  isRoving,
  selectOnClick,
  renderNode,
  onRowClick,
  onRowKeyDown,
  onRowFocus,
  tree,
}: TreeRowProps) {
  const elementProps: TreeRowElementProps = {
    className: cn(
      "flex items-center gap-control-gap rounded-sm pr-1 py-0.5 text-body text-text-primary",
      "outline-none focus-visible:focus-ring",
      "hover:bg-overlay-white-subtle cursor-pointer select-none",
      selected && "bg-accent-500/20 text-text-primary",
    ),
    style: {
      paddingLeft: `calc(var(--tree-level-offset, 16px) * ${depth.toString()} + 6px)`,
    },
    tabIndex: isRoving ? 0 : -1,
    role: "treeitem",
    "aria-level": depth + 1,
    "aria-expanded": hasChildren ? expanded : undefined,
    "aria-selected": selectOnClick ? selected : undefined,
    "data-selected": selected || undefined,
    "data-value": node.value,
    onClick: (event: React.MouseEvent) => {
      onRowClick(event, node.value, hasChildren);
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      onRowKeyDown(event, node.value);
    },
    onFocus: () => {
      onRowFocus(node.value);
    },
  };

  return renderNode({
    node,
    depth,
    expanded,
    hasChildren,
    selected,
    checked,
    indeterminate,
    level: depth,
    elementProps,
    tree,
  });
}, areTreeRowPropsEqual);

export const Tree = React.forwardRef<HTMLUListElement, TreeProps>(
  (
    {
      data,
      tree,
      renderNode = defaultRenderNode,
      expandOnClick = true,
      selectOnClick = false,
      levelOffset = 16,
      className,
      style,
      ...props
    },
    ref,
  ) => {
    const {
      initialize,
      expand,
      collapse,
      toggleExpanded,
      expandAllNodes,
      select,
      toggleSelected,
      expandedState,
      selectedState,
      checkedState,
    } = tree;

    React.useEffect(() => {
      initialize(data);
    }, [data, initialize]);

    const visible = React.useMemo(() => {
      const list: VisibleNode[] = [];
      buildVisibleList(data, expandedState, 0, list);
      return list;
    }, [data, expandedState]);

    const visibleValues = React.useMemo(() => visible.map((v) => v.node.value), [visible]);

    const selectedSet = React.useMemo(() => new Set(selectedState), [selectedState]);

    const checkStatusMap = React.useMemo(() => {
      if (checkedState.length === 0) {
        return null;
      }
      return computeCheckStatusMap(data, new Set(checkedState));
    }, [data, checkedState]);

    const containerRef = React.useRef<HTMLUListElement | null>(null);
    const setContainerRef = React.useCallback(
      (node: HTMLUListElement | null) => {
        containerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );

    const [focusedValue, setFocusedValue] = React.useState<string | null>(null);

    React.useEffect(() => {
      if (focusedValue !== null && !visibleValues.includes(focusedValue)) {
        setFocusedValue(null);
      }
    }, [focusedValue, visibleValues]);

    const focusValue = React.useCallback((value: string) => {
      setFocusedValue(value);
      const el = containerRef.current?.querySelector<HTMLElement>(
        `[data-value="${CSS.escape(value)}"]`,
      );
      el?.focus();
    }, []);

    const keyDownStateRef = React.useRef({
      data,
      visible,
      visibleValues,
      expandOnClick,
      selectOnClick,
      expand,
      collapse,
      toggleExpanded,
      expandAllNodes,
      select,
      toggleSelected,
    });

    React.useEffect(() => {
      keyDownStateRef.current = {
        data,
        visible,
        visibleValues,
        expandOnClick,
        selectOnClick,
        expand,
        collapse,
        toggleExpanded,
        expandAllNodes,
        select,
        toggleSelected,
      };
    });

    const handleRowClick = React.useCallback(
      (event: React.MouseEvent, value: string, hasChildren: boolean) => {
        setFocusedValue(value);
        if (expandOnClick && hasChildren) toggleExpanded(value);
        if (selectOnClick) {
          if (event.metaKey || event.ctrlKey) toggleSelected(value);
          else select(value);
        }
      },
      [expandOnClick, selectOnClick, toggleExpanded, toggleSelected, select],
    );

    const handleRowFocus = React.useCallback((value: string) => {
      setFocusedValue(value);
    }, []);

    const handleRowKeyDown = React.useCallback(
      (event: React.KeyboardEvent, value: string) => {
        const state = keyDownStateRef.current;
        const index = state.visibleValues.indexOf(value);
        if (index === -1) return;
        const item = state.visible[index];

        switch (event.key) {
          case "ArrowDown": {
            event.preventDefault();
            if (index + 1 < state.visibleValues.length) {
              focusValue(state.visibleValues[index + 1]);
            }
            return;
          }
          case "ArrowUp": {
            event.preventDefault();
            if (index > 0) focusValue(state.visibleValues[index - 1]);
            return;
          }
          case "ArrowRight": {
            event.preventDefault();
            if (item.hasChildren && !item.expanded) {
              state.expand(item.node.value);
            } else if (item.hasChildren && item.expanded) {
              const firstChild = item.node.children?.[0]?.value;
              if (firstChild !== undefined) focusValue(firstChild);
            }
            return;
          }
          case "ArrowLeft": {
            event.preventDefault();
            if (item.hasChildren && item.expanded) {
              state.collapse(item.node.value);
            } else {
              const parent = findParentValue(state.data, item.node.value, null);
              if (parent !== null) focusValue(parent);
            }
            return;
          }
          case "Home": {
            event.preventDefault();
            if (state.visibleValues.length > 0) focusValue(state.visibleValues[0]);
            return;
          }
          case "End": {
            event.preventDefault();
            if (state.visibleValues.length > 0) {
              focusValue(state.visibleValues[state.visibleValues.length - 1]);
            }
            return;
          }
          case "Enter":
          case " ": {
            event.preventDefault();
            if (state.selectOnClick) {
              if (event.metaKey || event.ctrlKey) state.toggleSelected(item.node.value);
              else state.select(item.node.value);
            } else if (state.expandOnClick && item.hasChildren) {
              state.toggleExpanded(item.node.value);
            }
            return;
          }
          case "*": {
            event.preventDefault();
            state.expandAllNodes();
            return;
          }
          default:
            return;
        }
      },
      [focusValue],
    );

    const firstSelected = selectedState.length > 0 ? selectedState[0] : undefined;
    const rovingValue: string | undefined =
      focusedValue ??
      (firstSelected !== undefined && visibleValues.includes(firstSelected)
        ? firstSelected
        : visibleValues.length > 0
          ? visibleValues[0]
          : undefined);

    const renderNodes = (nodes: TreeNodeData[], depth: number): React.ReactNode =>
      nodes.map((node) => {
        const hasChildren = (node.children?.length ?? 0) > 0;
        const expanded = expandedState[node.value] ?? false;
        const selected = selectedSet.has(node.value);
        const checkStatus = checkStatusMap?.get(node.value) ?? UNCHECKED_STATUS;
        const isRoving = rovingValue === node.value;

        return (
          <li key={node.value} role="none" style={{ ["--tree-level" as string]: depth.toString() }}>
            <TreeRow
              node={node}
              depth={depth}
              expanded={expanded}
              hasChildren={hasChildren}
              selected={selected}
              checked={checkStatus.checked}
              indeterminate={checkStatus.indeterminate}
              isRoving={isRoving}
              selectOnClick={selectOnClick}
              renderNode={renderNode}
              onRowClick={handleRowClick}
              onRowKeyDown={handleRowKeyDown}
              onRowFocus={handleRowFocus}
              tree={tree}
            />
            {hasChildren && expanded ? (
              <ul role="group" className="m-0 list-none p-0">
                {renderNodes(node.children ?? [], depth + 1)}
              </ul>
            ) : null}
          </li>
        );
      });

    return (
      <ul
        ref={setContainerRef}
        role="tree"
        className={cn("m-0 list-none p-0 font-sans text-body", className)}
        style={{ ["--tree-level-offset" as string]: `${levelOffset.toString()}px`, ...style }}
        {...props}
      >
        {renderNodes(data, 0)}
      </ul>
    );
  },
);
Tree.displayName = "Tree";
