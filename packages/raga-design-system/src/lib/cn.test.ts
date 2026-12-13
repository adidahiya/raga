import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TOKENS } from "../tokens/tokens.ts";
import { cn } from "./cn.ts";

const kebab = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();

void describe("cn", () => {
  void it("preserves foreground color alongside custom font-size tokens", () => {
    const merged = cn(
      "bg-accent-600 text-fg-on-accent border border-accent-500",
      "h-control-sm px-button-px-sm text-body-sm rounded-sm",
    );
    assert.ok(merged.includes("text-fg-on-accent"), `expected text-fg-on-accent in "${merged}"`);
    assert.ok(merged.includes("text-body-sm"), `expected text-body-sm in "${merged}"`);
  });

  void it("preserves custom font-size tokens when overriding text color", () => {
    const merged = cn("text-text-secondary text-body-sm", "text-success");
    assert.ok(merged.includes("text-body-sm"), `expected text-body-sm in "${merged}"`);
    assert.ok(merged.includes("text-success"), `expected text-success in "${merged}"`);
    assert.ok(!merged.includes("text-text-secondary"), `expected text-text-secondary removed`);
  });

  void it("overrides conflicting custom font-size tokens without dropping color", () => {
    const merged = cn("text-body text-text-primary", "text-caption");
    assert.equal(merged, "text-text-primary text-caption");
  });

  void it("recognizes every TOKENS.type entry as a font-size utility, not a color", () => {
    for (const typeKey of Object.keys(TOKENS.type)) {
      const sizeClass = `text-${kebab(typeKey)}`;
      const merged = cn("text-fg-on-accent", sizeClass);
      assert.ok(
        merged.includes("text-fg-on-accent") && merged.includes(sizeClass),
        `expected both text-fg-on-accent and ${sizeClass} in "${merged}"`,
      );
    }
  });

  void it("recognizes every TOKENS.shadow entry as a shadow utility, not a shadow color", () => {
    for (const shadowKey of Object.keys(TOKENS.shadow)) {
      const shadowClass = `shadow-${kebab(shadowKey)}`;
      const merged = cn("shadow-sm", shadowClass);
      assert.equal(merged, shadowClass);
    }
  });
});
