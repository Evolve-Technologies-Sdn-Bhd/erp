// Sign-in mode for this file only: set before the app module is loaded (it is required inside beforeAll).
process.env.AUTH_MODE = 'jwt';
process.env.JWT_SECRET = 'e2e-only-secret-0123456789abcdef0123456789abcdef';
process.env.DEMO_ADMIN_2FA_BYPASS_CODE = '123456';

import { TENANT_ID } from '../prisma/seed/util';
import type { Api } from './e2e-helpers';

/**
 * The company's default password (7 Dec 2026, a client's Sales App slides): a new user starts on it, signs in once
 * with it and must pick a password of their own (upper case, lower case and a digit); an administrator can put a user
 * back on it. Against the API with AUTH_MODE=jwt.
 */
describe('Default password and the first sign-in (end to end, AUTH_MODE=jwt)', () => {
  let api: Api;
  let base = '';
  let helpers: typeof import('./e2e-helpers');
  let admin = '';
  let userId = '';

  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    helpers = require('./e2e-helpers');
    helpers.reseed();
    api = await helpers.startApi();
    base = `${(await api.app.getUrl()).replace('[::1]', '127.0.0.1')}/api/v1`;
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    helpers?.reseed();
  }, 300_000);

  async function call<T = any>(method: string, route: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${base}/${route}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    return { status: res.status, body: (await res.json().catch(() => null)) as T };
  }
  const signIn = (identifier: string, password: string) => call('POST', 'auth/sign-in', { body: { identifier, password } });

  it('lets the administrator set a default password and the mixed-case rule', async () => {
    // ADM needs two-factor: the demo code stands in for the app.
    const first = await signIn('ADM', 'Zora-demo-2026');
    const done = await call('POST', 'auth/two-factor/setup', { body: { ticket: first.body.ticket, code: '123456' } });
    expect(done.status).toBe(200);
    admin = done.body.accessToken;
    const view = await call('GET', 'config/settings/sign-in', { token: admin });
    expect(view.body.defaultPasswordSet).toBe(false);
    const saved = await call('PATCH', 'config/settings/sign-in', { token: admin, body: { version: view.body.version, passwordMinLength: 8, passwordMixedCase: true, defaultPassword: 'company-default-1234' } });
    expect(saved.status).toBe(200);
    expect(saved.body.defaultPasswordSet).toBe(true);
    expect(saved.body.settings).toMatchObject({ passwordMinLength: 8, passwordMixedCase: true });
    // The password itself is never sent back, nor written in the log.
    expect(JSON.stringify(saved.body)).not.toContain('company-default-1234');
    const log = await api.prisma.sysActivity.findFirstOrThrow({ where: { tenantId: TENANT_ID, docNo: 'sign_in' }, orderBy: { createdAt: 'desc' } });
    expect(log.message).toContain('Default password set');
    expect(log.message).not.toContain('company-default-1234');
  });

  it('starts a new user on it, with an email that does not carry the password', async () => {
    const r = await call('POST', 'config/users', {
      token: admin,
      body: { code: 'AGENT9', name: 'Agent Nine', email: 'agent9@example.com', roles: [{ roleCode: 'SALES_AGENT' }], branches: ['HQ'], defaultBranch: 'HQ' },
    });
    expect(r.status).toBe(201);
    userId = r.body.id;
    expect(r.body.signIn).toMatchObject({ hasPassword: true, onDefaultPassword: true });
    expect(r.body.allowedActions).toContain('reset-password');
    const user = await api.prisma.sysUser.findFirstOrThrow({ where: { tenantId: TENANT_ID, code: 'AGENT9' } });
    expect(user.mustChangePassword).toBe(true);
    const mail = await api.prisma.sysEmailLog.findFirstOrThrow({ where: { tenantId: TENANT_ID, entityId: user.id, templateKey: 'sign_in.default_new' } });
    expect(mail.body).not.toContain('company-default-1234');
    // No set-password link with a default password.
    expect(await api.prisma.sysAuthToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('asks for a password of their own after the default one, by the rules, before anything else', async () => {
    const first = await signIn('AGENT9', 'company-default-1234');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ step: 'CHANGE_PASSWORD', hint: 'At least 8 characters, with an upper case letter, a lower case letter and a digit. Common passwords are refused.' });
    expect(first.body.accessToken).toBeUndefined();

    const weak = await call('POST', 'auth/change-password', { body: { ticket: first.body.ticket, newPassword: 'kenanga88' } });
    expect(weak).toMatchObject({ status: 400, body: { errors: [{ field: 'newPassword', message: 'Use an upper case letter, a lower case letter and a digit.' }] } });
    const same = await call('POST', 'auth/change-password', { body: { ticket: first.body.ticket, newPassword: 'company-default-1234' } });
    expect(same.status).toBe(400);
    const ok = await call('POST', 'auth/change-password', { body: { ticket: first.body.ticket, newPassword: 'Kenanga-2026' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ step: 'DONE' });
    expect(typeof ok.body.accessToken).toBe('string');
    expect((await call('GET', 'me', { token: ok.body.accessToken })).body.user.code).toBe('AGENT9');

    // The ticket works once: the default password no longer signs in.
    expect((await call('POST', 'auth/change-password', { body: { ticket: first.body.ticket, newPassword: 'Another-2026' } })).status).toBe(401);
    expect((await signIn('AGENT9', 'company-default-1234')).status).toBe(401);
    expect((await signIn('AGENT9', 'Kenanga-2026')).body.step).toBe('DONE');
  });

  it('lets the administrator put a user back on the default password, signing them out and telling them', async () => {
    const signedIn = await signIn('AGENT9', 'Kenanga-2026');
    const r = await call('POST', `config/users/${userId}/reset-password`, { token: admin });
    expect(r.status).toBe(200);
    expect(r.body.signIn).toMatchObject({ onDefaultPassword: true, openSessions: 0 });
    expect((await call('GET', 'me', { token: signedIn.body.accessToken })).status).toBe(401);
    expect((await signIn('AGENT9', 'Kenanga-2026')).status).toBe(401);
    expect((await signIn('AGENT9', 'company-default-1234')).body.step).toBe('CHANGE_PASSWORD');
    const user = await api.prisma.sysUser.findFirstOrThrow({ where: { tenantId: TENANT_ID, code: 'AGENT9' } });
    expect(await api.prisma.sysEmailLog.count({ where: { entityId: user.id, templateKey: 'sign_in.default_reset' } })).toBe(1);
  });

  it('refuses the reset when the company has no default password', async () => {
    const view = await call('GET', 'config/settings/sign-in', { token: admin });
    const off = await call('PATCH', 'config/settings/sign-in', { token: admin, body: { version: view.body.version, defaultPassword: null } });
    expect(off.body.defaultPasswordSet).toBe(false);
    const r = await call('POST', `config/users/${userId}/reset-password`, { token: admin });
    expect(r).toMatchObject({ status: 409, body: { code: 'NO_DEFAULT_PASSWORD' } });
  });
});
