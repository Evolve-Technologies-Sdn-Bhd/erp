/**
 * Who an email comes from (3 Dec 2026, the client's decision): every email to customers and suppliers goes out from the
 * company's own addresses, never a user's; users' addresses are for signing in only. The company sets a default, may set
 * one per branch and one per kind of email; the kind wins over the branch, the branch over the company. Reply-To works
 * the same way, and falls back to the From address. Sign-in emails (kind SYSTEM) use the company's. Pure functions.
 */

export const EMAIL_SENDERS_KEY = 'email.senders';
/** The kind of the sign-in and password emails. */
export const SYSTEM_KIND = 'SYSTEM';

export interface SenderPair {
  from: string | null;
  replyTo: string | null;
}

export interface EmailSenders {
  company: SenderPair;
  branches: Record<string, SenderPair>;
  kinds: Record<string, SenderPair>;
}

export const NO_SENDERS: EmailSenders = { company: { from: null, replyTo: null }, branches: {}, kinds: {} };

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null);
const pairOf = (v: unknown): SenderPair => {
  const o = (v ?? {}) as Record<string, unknown>;
  return { from: clean(o.from), replyTo: clean(o.replyTo) };
};
const mapOf = (v: unknown): Record<string, SenderPair> => {
  const out: Record<string, SenderPair> = {};
  for (const [k, p] of Object.entries((v ?? {}) as Record<string, unknown>)) {
    const pair = pairOf(p);
    if (pair.from || pair.replyTo) out[k] = pair;
  }
  return out;
};

/** The settings as kept in sys_setting; anything unreadable counts as not set. */
export function readSenders(value: unknown): EmailSenders {
  const o = (value ?? {}) as Record<string, unknown>;
  return { company: pairOf(o.company), branches: mapOf(o.branches), kinds: mapOf(o.kinds) };
}

/** The From and Reply-To of one email: its kind's, else its branch's, else the company's. */
export function resolveSender(s: EmailSenders, kind: string, branchCode: string | null | undefined): SenderPair {
  const layers = [s.kinds[kind], kind === SYSTEM_KIND ? undefined : branchCode ? s.branches[branchCode] : undefined, s.company].filter(Boolean) as SenderPair[];
  const from = layers.find((l) => l.from)?.from ?? null;
  const replyTo = layers.find((l) => l.replyTo)?.replyTo ?? from;
  return { from, replyTo };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Every address must look like an email; a branch or kind may leave both empty to follow the layer above. */
export function senderErrors(s: EmailSenders): { field: string; message: string }[] {
  const errors: { field: string; message: string }[] = [];
  const check = (field: string, v: string | null) => {
    if (v && !EMAIL.test(v)) errors.push({ field, message: `${v} is not an email address.` });
  };
  check('company.from', s.company.from);
  check('company.replyTo', s.company.replyTo);
  for (const [k, p] of Object.entries(s.branches)) (check(`branches.${k}.from`, p.from), check(`branches.${k}.replyTo`, p.replyTo));
  for (const [k, p] of Object.entries(s.kinds)) (check(`kinds.${k}.from`, p.from), check(`kinds.${k}.replyTo`, p.replyTo));
  if (!s.company.from && (Object.keys(s.branches).length || Object.keys(s.kinds).length)) {
    errors.push({ field: 'company.from', message: 'Give the company address first: it sends every email the others do not.' });
  }
  return errors;
}

/** "Company from a@x → b@x; branch PNG from … " for the activity line; empty when nothing changed. */
export function senderChanges(was: EmailSenders, now: EmailSenders): string[] {
  const out: string[] = [];
  const pair = (label: string, a: SenderPair | undefined, b: SenderPair | undefined) => {
    for (const f of ['from', 'replyTo'] as const) {
      const x = a?.[f] ?? null;
      const y = b?.[f] ?? null;
      if (x !== y) out.push(`${label} ${f === 'from' ? 'From' : 'Reply-To'} ${x ?? 'not set'} → ${y ?? 'not set'}`);
    }
  };
  pair('Company', was.company, now.company);
  for (const k of [...new Set([...Object.keys(was.branches), ...Object.keys(now.branches)])].sort()) pair(`Branch ${k}`, was.branches[k], now.branches[k]);
  for (const k of [...new Set([...Object.keys(was.kinds), ...Object.keys(now.kinds)])].sort()) pair(k, was.kinds[k], now.kinds[k]);
  return out;
}
