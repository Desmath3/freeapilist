// Shared by the trusted, dependency-free PR check and the Astro catalog schema.
// Keep this browser-compatible. Network checks have a separate DNS and redirect policy.
const credential =
  /(?:^|[^a-z0-9])(?:x[-_])?(?:api[-_ ]?key|key|(?:access|refresh|auth|id)?[-_ ]?token|client[-_ ]?secret|secret|passw(?:or)?d|authorization|signature|sig|x-amz-signature|x-goog-signature)\s*[:=]/i
const token =
  /\b(?:gh[pousr]_[\w-]{16,}|github_pat_[\w-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|sk-(?:proj-)?[\w-]{16,}|[sr]k_(?:test|live)_[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})\b/
const referral =
  /[?&#;](?:ref(?:errer|erral)?|referral[-_]?(?:code|id)|aff(?:iliate)?(?:[-_]?(?:id|code))?|utm_[\w-]+|gclid|fbclid)(?:=|[&#;]|$)/i
const hidden = /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u

// Also inspect encoded delimiters and parameter names, including in fragments.
function decoded(text) {
  for (let n = 0; n < 3 && /%[a-f\d]{2}/i.test(text); n++) {
    try {
      text = decodeURIComponent(text)
    } catch {
      return "\0"
    }
  }
  return text
}

export function hasCredential(value) {
  const text = decoded(value)
  return (
    credential.test(text) ||
    token.test(text) ||
    /\bBearer\s+[\w.~+/-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----/i.test(text) ||
    /https?:\/\/[^/?#\s]*@/i.test(text) ||
    /\/(?:api[-_]?key|key|token|access[-_]?token|secret|password)\/(?!\{)[\w-]{16,}(?:[/?#]|$)/i.test(
      text,
    )
  )
}

export function isPublicText(value) {
  return (
    typeof value === "string" &&
    !hidden.test(decoded(value)) &&
    !hasCredential(value) &&
    !referral.test(decoded(value))
  )
}

export function isEvidenceUrl(value) {
  if (
    !isPublicText(value) ||
    value.length > 2048 ||
    !/^https:\/\/[^/]/i.test(value) ||
    /[\s\\]/.test(value) ||
    /\\|%[a-f\d]{2}/i.test(decoded(value))
  )
    return false
  const url = URL.parse(value)
  if (!url || url.username || url.password || url.port) return false
  const host = url.hostname
  // URL normalizes integer, octal and hexadecimal IPv4 spellings. Require a DNS name.
  return (
    host.length <= 253 &&
    host.includes(".") &&
    !/\d$/.test(host) &&
    !/(?:^|\.)(?:localhost|local|internal|invalid|lan|home\.arpa|onion|test|example)$/i.test(
      host,
    ) &&
    host.split(".").every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
  )
}

export function isEndpoint(value) {
  return (
    isPublicText(value) &&
    /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS) \/(?!\/)[^\s?#\\]*$/.test(value) &&
    !/[?#\\]/.test(decoded(value))
  )
}
