import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CLOUD_TOKEN_FILENAME, CloudTokenStore, type SafeStorageLike } from "./cloudTokenStore.js";

function createFakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => Buffer.from(`enc:${plainText}`, "utf8"),
    decryptString: (encrypted: Buffer) => {
      const str = encrypted.toString("utf8");
      return str.startsWith("enc:") ? str.slice(4) : str;
    },
  };
}

describe("CloudTokenStore", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("encrypts token to cloud-token.enc with 0600 permissions, loads, and clears it", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-token-test-"));
    tempDirs.push(dir);

    const store = new CloudTokenStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(true),
    });

    expect(store.isConfigured()).toBe(false);
    expect(store.loadToken()).toBeNull();

    store.setToken("  secret-bearer-token-123  ");
    expect(store.isConfigured()).toBe(true);
    expect(store.loadToken()).toBe("secret-bearer-token-123");

    const mode = statSync(path.join(dir, CLOUD_TOKEN_FILENAME)).mode & 0o777;
    expect(mode).toBe(0o600);

    store.clearToken();
    expect(store.isConfigured()).toBe(false);
    expect(store.loadToken()).toBeNull();
  });

  it("throws when token is empty or safeStorage is unavailable", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "raga-token-test-"));
    tempDirs.push(dir);

    const unavailable = new CloudTokenStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(false),
    });
    expect(() => {
      unavailable.setToken("abc");
    }).toThrow(/safeStorage/i);

    const available = new CloudTokenStore({
      userDataDir: dir,
      safeStorage: createFakeSafeStorage(true),
    });
    expect(() => {
      available.setToken("   ");
    }).toThrow(/empty/i);
  });
});
