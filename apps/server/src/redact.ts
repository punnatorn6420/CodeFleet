// Takes secrets out of everything that is stored or shown.
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[private key]'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '[key]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,})/g, '[key]'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/g, '[token]'],
  [/\b(bearer)\s+[\w.~+/-]{16,}=*/gi, '$1 [token]'],
  [/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[secret]@'],
  // NAME_SECRET=value and "apiKey": "value"
  [/((?:[\w-]*(?:secret|password|passwd|api[_-]?key|access[_-]?key|auth[_-]?token|access[_-]?token|private[_-]?key|connectionstring)[\w-]*)\\?["']?\s*[:=]\s*\\?["']?)([^\s"'\\,;]{6,})/gi, '$1[secret]'],
];
/** Files that no agent may open, as patterns of a name. */
export const SECRET_FILES = ['.env', '.env.*', '*.pem', '*.pfx', '*.key', 'appsettings*.json'];
const secretName = new RegExp(`^(${SECRET_FILES.map((name) => name.replaceAll('.', '\\.').replaceAll('*', '.*')).join('|')})$`, 'i');
export const isSecretFile = (path: string) => secretName.test(path.split(/[\\/]/).at(-1) ?? '');

export const redact = (text: string) => PATTERNS.reduce((left, [pattern, into]) => left.replace(pattern, into), text);

/** The same for every text inside a value. */
export function redactAll<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map(redactAll) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inside]) => [key, redactAll(inside)])) as T;
  return value;
}
