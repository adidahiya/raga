import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Private Main → Utility process message channel used to deliver the decrypted
 * Bearer token directly into utility process memory. Never exposed to the renderer.
 */
export const INTERNAL_CLOUD_TOKEN_UPDATED = "__internal:cloudTokenUpdated" as const;

export const CLOUD_TOKEN_FILENAME = "cloud-token.enc";

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export class CloudTokenStore {
  private readonly tokenFilePath: string;
  private readonly safeStorage: SafeStorageLike;

  constructor(options: { userDataDir: string; safeStorage: SafeStorageLike }) {
    this.tokenFilePath = path.join(options.userDataDir, CLOUD_TOKEN_FILENAME);
    this.safeStorage = options.safeStorage;
  }

  isConfigured(): boolean {
    return existsSync(this.tokenFilePath);
  }

  setToken(plainTextToken: string): void {
    const trimmed = plainTextToken.trim();
    if (trimmed.length === 0) {
      throw new Error("Cloud API token must not be empty");
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error("OS keychain encryption (safeStorage) is unavailable");
    }
    const encrypted = this.safeStorage.encryptString(trimmed);
    mkdirSync(path.dirname(this.tokenFilePath), { recursive: true });
    writeFileSync(this.tokenFilePath, encrypted, { mode: 0o600 });
    chmodSync(this.tokenFilePath, 0o600);
  }

  clearToken(): void {
    if (existsSync(this.tokenFilePath)) {
      rmSync(this.tokenFilePath, { force: true });
    }
  }

  loadToken(): string | null {
    if (!existsSync(this.tokenFilePath)) {
      return null;
    }
    if (!this.safeStorage.isEncryptionAvailable()) {
      return null;
    }
    const encrypted = readFileSync(this.tokenFilePath);
    const decrypted = this.safeStorage.decryptString(encrypted).trim();
    return decrypted.length > 0 ? decrypted : null;
  }
}
