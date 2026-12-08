import { installerFields } from './installer.rules';

describe('installer codes (7 Dec 2026)', () => {
  it('takes a code with an email, in capitals', () => {
    expect(installerFields({ installerCode: 'ins001', email: 'Heng@Mail.com' }, null)).toEqual({ installerCode: 'INS001', email: 'heng@mail.com', errors: [] });
  });

  it('needs an email with a code, and a code in the right shape', () => {
    expect(installerFields({ installerCode: 'INS001' }, null).errors.map((e) => e.field)).toEqual(['email']);
    expect(installerFields({ installerCode: 'INS 001', email: 'a@b.co' }, null).errors.map((e) => e.field)).toEqual(['installerCode']);
    expect(installerFields({ email: 'not-an-email' }, null).errors.map((e) => e.field)).toEqual(['email']);
  });

  it('never changes a code once set; left out keeps both', () => {
    const before = { installerCode: 'INS001', email: 'a@b.co' };
    expect(installerFields({ installerCode: 'INS002', email: 'a@b.co' }, before).errors[0]!.message).toMatch(/never changes/);
    expect(installerFields({}, before)).toEqual({ installerCode: 'INS001', email: 'a@b.co', errors: [] });
    expect(installerFields({ installerCode: 'ins001', email: 'c@d.co' }, before)).toEqual({ installerCode: 'INS001', email: 'c@d.co', errors: [] });
  });

  it('leaves a person without a code alone', () => {
    expect(installerFields({}, null)).toEqual({ installerCode: null, email: null, errors: [] });
  });
});
