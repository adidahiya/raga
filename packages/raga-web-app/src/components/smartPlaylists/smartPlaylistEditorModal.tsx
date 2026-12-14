import { Button, Input } from "@adahiya/raga-design-system";
import {
  type SmartPlaylistField,
  type SmartPlaylistOperator,
  type SmartPlaylistRule,
  type SmartPlaylistRuleGroup,
  UtilityRpcChannel,
} from "@adahiya/raga-types";
import { useEffect, useState } from "react";

export interface SmartPlaylistEditorModalProps {
  open: boolean;
  onClose: () => void;
}

const DEFAULT_RULE: SmartPlaylistRule = {
  kind: "rule",
  id: "rule-1",
  field: "genre",
  operator: "contains",
  value: "House",
};

const FIELD_OPTIONS: { value: SmartPlaylistField; label: string }[] = [
  { value: "genre", label: "Genre" },
  { value: "artist", label: "Artist" },
  { value: "title", label: "Title" },
  { value: "bpm", label: "BPM" },
  { value: "rating", label: "Rating" },
  { value: "format", label: "Format" },
];

const NUMERIC_FIELDS = new Set<SmartPlaylistField>(["bpm", "rating"]);

function getOperatorsForField(
  field: SmartPlaylistField,
): { value: SmartPlaylistOperator; label: string }[] {
  if (NUMERIC_FIELDS.has(field)) {
    return [
      { value: "equals", label: "equals" },
      { value: "notEquals", label: "does not equal" },
      { value: "gte", label: ">=" },
      { value: "lte", label: "<=" },
      { value: "gt", label: ">" },
      { value: "lt", label: "<" },
    ];
  }
  if (field === "format") {
    return [
      { value: "equals", label: "equals" },
      { value: "notEquals", label: "does not equal" },
    ];
  }
  return [
    { value: "contains", label: "contains" },
    { value: "equals", label: "equals" },
    { value: "notEquals", label: "does not equal" },
  ];
}

function isRuleValid(rule: SmartPlaylistRule): boolean {
  const allowedOps = getOperatorsForField(rule.field);
  if (!allowedOps.some((op) => op.value === rule.operator)) {
    return false;
  }
  if (NUMERIC_FIELDS.has(rule.field)) {
    if (typeof rule.value === "number") {
      return Number.isFinite(rule.value);
    }
    if (typeof rule.value === "string") {
      const trimmed = rule.value.trim();
      return trimmed.length > 0 && Number.isFinite(Number(trimmed));
    }
    return false;
  }
  return typeof rule.value === "string" ? rule.value.trim().length > 0 : rule.value !== undefined;
}

export function SmartPlaylistEditorModal({ open, onClose }: SmartPlaylistEditorModalProps) {
  const [name, setName] = useState("Peak Time House");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [rules, setRules] = useState<SmartPlaylistRule[]>([DEFAULT_RULE]);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    const api = window.api as {
      request?: <T>(channel: UtilityRpcChannel, payload: unknown) => Promise<T>;
    };
    if (typeof api.request !== "function") {
      return;
    }
    const ruleGroup: SmartPlaylistRuleGroup = {
      kind: "group",
      id: "root",
      match,
      children: rules,
    };
    void api
      .request<{ count: number }>(UtilityRpcChannel.SMART_PLAYLISTS_PREVIEW, {
        rules: ruleGroup,
      })
      .then((res) => {
        if (!cancelled) {
          setPreviewCount(res.count);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewCount(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, match, rules]);

  if (!open) {
    return null;
  }

  const updateRule = (idx: number, patch: Partial<SmartPlaylistRule>) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const allRulesValid = rules.length > 0 && rules.every(isRuleValid);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0 || !allRulesValid) {
      return;
    }
    setIsSaving(true);
    try {
      const api = window.api as {
        request?: (channel: UtilityRpcChannel, payload: unknown) => Promise<unknown>;
      };
      if (typeof api.request === "function") {
        const smartRules: SmartPlaylistRuleGroup = {
          kind: "group",
          id: "root",
          match,
          children: rules,
        };
        await api.request(UtilityRpcChannel.PLAYLISTS_CREATE, {
          name: trimmed,
          kind: "smart",
          smartRules,
        });
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      aria-label="Smart Playlist Editor"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
    >
      <div className="flex w-full max-w-lg flex-col gap-3 rounded-lg border border-border-default bg-surface-1 p-4 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-body-md font-semibold text-text-primary">New Smart Playlist</h2>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-body-xs text-text-secondary">Playlist Name</span>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </label>

        <div className="flex items-center gap-2 text-body-xs text-text-secondary">
          <span>Match</span>
          <select
            aria-label="Match mode"
            className="rounded border border-border-default bg-surface-2 px-2 py-1 text-text-primary"
            value={match}
            onChange={(e) => {
              setMatch(e.target.value === "any" ? "any" : "all");
            }}
          >
            <option value="all">ALL</option>
            <option value="any">ANY</option>
          </select>
          <span>of the following rules:</span>
        </div>

        <div className="flex flex-col gap-2">
          {rules.map((rule, idx) => {
            const fieldOps = getOperatorsForField(rule.field);
            return (
              <div key={rule.id} className="flex items-center gap-2">
                <select
                  aria-label={`Rule ${String(idx + 1)} field`}
                  className="rounded border border-border-default bg-surface-2 px-2 py-1 text-body-xs text-text-primary"
                  value={rule.field}
                  onChange={(e) => {
                    const nextField = e.target.value as SmartPlaylistField;
                    const nextOps = getOperatorsForField(nextField);
                    const nextOp = nextOps.some((op) => op.value === rule.operator)
                      ? rule.operator
                      : nextOps[0].value;
                    updateRule(idx, { field: nextField, operator: nextOp });
                  }}
                >
                  {FIELD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={`Rule ${String(idx + 1)} operator`}
                  className="rounded border border-border-default bg-surface-2 px-2 py-1 text-body-xs text-text-primary"
                  value={rule.operator}
                  onChange={(e) => {
                    updateRule(idx, { operator: e.target.value as SmartPlaylistOperator });
                  }}
                >
                  {fieldOps.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <Input
                  aria-label={`Rule ${String(idx + 1)} value`}
                  className="flex-1"
                  value={
                    typeof rule.value === "string" || typeof rule.value === "number"
                      ? String(rule.value)
                      : ""
                  }
                  onChange={(e) => {
                    const raw = e.target.value;
                    const numericField = rule.field === "bpm" || rule.field === "rating";
                    updateRule(idx, {
                      value:
                        numericField && raw !== "" && !Number.isNaN(Number(raw))
                          ? Number(raw)
                          : raw,
                    });
                  }}
                />

                {rules.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRules((prev) => prev.filter((_, i) => i !== idx));
                    }}
                  >
                    ×
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-1">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setRules((prev) => [
                ...prev,
                { ...DEFAULT_RULE, id: `rule-${String(prev.length + 1)}` },
              ]);
            }}
          >
            + Add Rule
          </Button>
          <span className="text-body-xs text-text-secondary" data-testid="smart-preview-count">
            {previewCount !== null
              ? `${String(previewCount)} matching track${previewCount === 1 ? "" : "s"}`
              : "Evaluating..."}
          </span>
        </div>

        <div className="flex justify-end gap-2 border-t border-border-default pt-3">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={isSaving || name.trim().length === 0 || !allRulesValid}
            size="sm"
            onClick={() => void handleSave()}
          >
            {isSaving ? "Saving..." : "Save Smart Playlist"}
          </Button>
        </div>
      </div>
    </div>
  );
}
