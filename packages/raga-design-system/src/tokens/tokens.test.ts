import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { contrastRatio, fmtRatio } from "../lib/contrast.ts";
import { THEMES } from "./tokens.ts";

const WCAG_AA_NORMAL_TEXT = 4.5;

void describe("theme token contrast (WCAG AA)", () => {
  for (const [themeName, tokens] of Object.entries(THEMES)) {
    void describe(`${themeName} theme`, () => {
      const pairs: [label: string, fg: string, bg: string][] = [
        ["text.primary on surface.0", tokens.text.primary, tokens.surface[0]],
        ["text.primary on surface.1", tokens.text.primary, tokens.surface[1]],
        ["text.secondary on surface.1", tokens.text.secondary, tokens.surface[1]],
        ["text.secondary on surface.2", tokens.text.secondary, tokens.surface[2]],
        ["text.accent on surface.1", tokens.text.accent, tokens.surface[1]],
        ["text.warm on surface.1", tokens.text.warm, tokens.surface[1]],
        ["semantic.success on surface.1", tokens.semantic.success, tokens.surface[1]],
        ["semantic.warning on surface.1", tokens.semantic.warning, tokens.surface[1]],
        ["semantic.danger on surface.1", tokens.semantic.danger, tokens.surface[1]],
        ["semantic.info on surface.1", tokens.semantic.info, tokens.surface[1]],
        ["fg.onAccent on accent.600 (primary button)", tokens.fg.onAccent, tokens.accent[600]],
        [
          "fg.onDanger on semantic.danger (danger button)",
          tokens.fg.onDanger,
          tokens.semantic.danger,
        ],
        ["fg.onWarm on accent2.500 (warm button)", tokens.fg.onWarm, tokens.accent2[500]],
      ];

      for (const [label, fg, bg] of pairs) {
        void it(`${label} meets ${WCAG_AA_NORMAL_TEXT.toString()}:1`, () => {
          const ratio = contrastRatio(fg, bg);
          assert.ok(
            ratio >= WCAG_AA_NORMAL_TEXT,
            `${label} (${fg} on ${bg}) contrast ${fmtRatio(ratio)} is below ${WCAG_AA_NORMAL_TEXT.toString()}:1`,
          );
        });
      }
    });
  }
});
