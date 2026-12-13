function parseHexChannel(hex: string, offset: number): number {
  return Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
}

function linearizeChannel(channel: number): number {
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function parseHexRgb(color: string): [number, number, number] {
  const trimmed = color.trim().replace(/^#/, "");
  const normalized =
    trimmed.length === 3
      ? trimmed
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : trimmed;

  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Unsupported hex color: "${color}"`);
  }

  return [
    parseHexChannel(normalized, 0),
    parseHexChannel(normalized, 2),
    parseHexChannel(normalized, 4),
  ];
}

export function relativeLuminance(hexColor: string): number {
  const [r, g, b] = parseHexRgb(hexColor);
  return 0.2126 * linearizeChannel(r) + 0.7152 * linearizeChannel(g) + 0.0722 * linearizeChannel(b);
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function fmtRatio(ratio: number): string {
  return `${ratio.toFixed(2)}:1`;
}

export type ContrastRating = "AAA" | "AA" | "AA Large" | "Fail";

export function ratingFor(ratio: number): ContrastRating {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA Large";
  return "Fail";
}
