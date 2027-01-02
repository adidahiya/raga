interface SubtleCryptoWithTimingSafe extends SubtleCrypto {
  timingSafeEqual?: (a: BufferSource, b: BufferSource) => boolean;
}

async function sha256Bytes(value: string): Promise<Uint8Array<ArrayBuffer>> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

function constantTimeEqual(a: Uint8Array<ArrayBuffer>, b: Uint8Array<ArrayBuffer>): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }

  const subtle = crypto.subtle as SubtleCryptoWithTimingSafe;
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(a, b);
  }

  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Verifies `Authorization: Bearer <token>` against `expectedToken` using constant-time
 * comparison on SHA-256 digests so neither token bytes nor token length leak via timing.
 */
export async function verifyBearerToken(request: Request, expectedToken: string): Promise<boolean> {
  if (!expectedToken) {
    return false;
  }

  const authHeader = request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return false;
  }

  const providedToken = authHeader.slice("Bearer ".length);
  if (!providedToken) {
    return false;
  }

  const [providedHash, expectedHash] = await Promise.all([
    sha256Bytes(providedToken),
    sha256Bytes(expectedToken),
  ]);

  return constantTimeEqual(providedHash, expectedHash);
}
