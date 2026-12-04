import { readSenders, resolveSender, senderChanges, senderErrors, SYSTEM_KIND } from './mail-sender.rules';

describe('who an email comes from (3 Dec 2026)', () => {
  const s = readSenders({
    company: { from: 'Sales@Company.example', replyTo: 'office@company.example' },
    branches: { PNG: { from: 'penang@company.example' }, HQ: { from: '', replyTo: '' } },
    kinds: { SALES_INVOICE: { from: 'account@company.example' } },
  });

  it('takes the kind first, then the branch, then the company; Reply-To the same way', () => {
    expect(resolveSender(s, 'SALES_QUOTATION', 'HQ')).toEqual({ from: 'sales@company.example', replyTo: 'office@company.example' });
    expect(resolveSender(s, 'SALES_QUOTATION', 'PNG')).toEqual({ from: 'penang@company.example', replyTo: 'office@company.example' });
    expect(resolveSender(s, 'SALES_INVOICE', 'PNG')).toEqual({ from: 'account@company.example', replyTo: 'office@company.example' });
  });

  it('sends sign-in emails from the company, and falls back to From for Reply-To', () => {
    expect(resolveSender(s, SYSTEM_KIND, 'PNG').from).toBe('sales@company.example');
    expect(resolveSender(readSenders({ company: { from: 'a@b.co' } }), 'X', null)).toEqual({ from: 'a@b.co', replyTo: 'a@b.co' });
    expect(resolveSender(readSenders(null), 'X', 'HQ')).toEqual({ from: null, replyTo: null });
  });

  it('drops empty branches and kinds, and checks addresses', () => {
    expect(s.branches.HQ).toBeUndefined();
    expect(senderErrors(readSenders({ company: { from: 'not-an-email' } }))).toEqual([{ field: 'company.from', message: 'not-an-email is not an email address.' }]);
    expect(senderErrors(readSenders({ kinds: { X: { from: 'x@y.co' } } }))[0]?.field).toBe('company.from');
  });

  it('says what changed', () => {
    expect(senderChanges(readSenders(null), s)).toContain('Company From not set → sales@company.example');
    expect(senderChanges(s, s)).toEqual([]);
  });
});
