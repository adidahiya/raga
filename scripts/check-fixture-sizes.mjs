#!/usr/bin/env node
import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const FIXTURES_DIR = resolve(import.meta.dirname, "..", "test-fixtures");
const MAX_FILE_BYTES = 1024 * 1024; // 1 MiB per file
const MAX_TOTAL_BYTES = 5 * 1024 * 1024; // 5 MiB total

function walkFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

const files = walkFiles(FIXTURES_DIR);
let totalBytes = 0;
const oversized = [];

for (const file of files) {
  const { size } = statSync(file);
  totalBytes += size;
  const rel = relative(FIXTURES_DIR, file);
  const kb = (size / 1024).toFixed(1);
  console.log(`  ${rel}: ${kb} KiB`);
  if (size > MAX_FILE_BYTES) {
    oversized.push({ rel, size });
  }
}

console.log(
  `Total test-fixtures size: ${(totalBytes / 1024).toFixed(1)} KiB (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB)`,
);

if (oversized.length > 0) {
  for (const { rel, size } of oversized) {
    console.error(
      `ERROR: Fixture '${rel}' is ${(size / (1024 * 1024)).toFixed(2)} MiB, exceeding the 1.00 MiB per-file limit.`,
    );
  }
  process.exit(1);
}

if (totalBytes > MAX_TOTAL_BYTES) {
  console.error(
    `ERROR: Total test-fixtures size (${(totalBytes / (1024 * 1024)).toFixed(2)} MiB) exceeds the 5.00 MiB limit.`,
  );
  process.exit(1);
}

console.log("All test fixtures are within size limits.");
