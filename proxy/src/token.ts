/**
 * Install tokens. Registering gives the app a random install ID signed with
 * TOKEN_SECRET: `v1.<id>.<hmac>`. There is no device attestation on desktop, so a
 * token can be copied; quotas and the daily budget are what bound the cost.
 */

const enc = new TextEncoder()

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))))
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function newInstallId(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(16)))
}

export async function issueToken(id: string, secret: string): Promise<string> {
  return `v1.${id}.${await hmac(secret, `v1.${id}`)}`
}

/** Returns the install ID, or null if the token is malformed or not signed by us. */
export async function verifyToken(token: string, secret: string): Promise<string | null> {
  const m = /^v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return null
  return sameText(await hmac(secret, `v1.${m[1]}`), m[2]!) ? m[1]! : null
}
