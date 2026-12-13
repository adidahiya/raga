import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "display",
            "headline",
            "title",
            "body",
            "body-sm",
            "caption",
            "micro",
            "nano",
            "h1",
            "h2",
            "mono-lg",
            "mono-md",
            "mono-sm",
            "mono-xs",
          ],
        },
      ],
      shadow: [
        {
          shadow: [
            "button-primary",
            "button-warm",
            "button-danger",
            "knob-glow",
            "switch-thumb",
            "pill-success",
            "pill-warning",
            "pill-danger",
            "pill-info",
            "tooltip",
            "popover",
            "card-elevated",
            "avatar-glow",
            "icon-pill-glow",
          ],
        },
      ],
      tracking: [{ tracking: ["label", "header"] }],
      rounded: [{ rounded: ["xs", "sm", "md", "lg", "xl", "pill"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
