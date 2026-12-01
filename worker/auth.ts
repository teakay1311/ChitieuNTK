import { betterAuth } from 'better-auth';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { bearer } from 'better-auth/plugins';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

export const desktopOrigin = 'app://chitieu';
export const authTables = {
  user: { modelName: 'app_users' },
  account: { modelName: 'app_auth_accounts' },
  session: { modelName: 'app_auth_sessions' },
  verification: { modelName: 'app_auth_verifications' },
};

export type AuthEnv = {
  APP_URL: string;
  AUTH_SECRET: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
};

export function authOptions(env: AuthEnv, database: Pool) {
  async function sendEmail(to: string | undefined, subject: string, link: string) {
    if (!to) throw new Error('Account has no email');
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('Email configuration is missing');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text: subject + '\n\n' + link }),
    });
    if (!response.ok) throw new Error('Email provider rejected the message');
  }
  return {
    ...authTables,
    appName: 'Chi Tiêu NTK',
    baseURL: env.APP_URL,
    basePath: '/api/auth',
    secret: env.AUTH_SECRET,
    database,
    trustedOrigins: [env.APP_URL, desktopOrigin],
    advanced: {
      useSecureCookies: new URL(env.APP_URL).protocol === 'https:',
      database: { generateId: 'uuid' as const },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }: { hash: string; password: string }) =>
          /^\$2[ab]\$/.test(hash) ? bcrypt.compare(password, hash) : verifyPassword({ hash, password }),
      },
      sendResetPassword: async ({ user, url }: { user: { email?: string }; url: string }) =>
        sendEmail(user.email, 'Đặt lại mật khẩu Chi Tiêu NTK', url),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }: { user: { email?: string }; url: string }) =>
        sendEmail(user.email, 'Xác nhận email Chi Tiêu NTK', url),
    },
    plugins: [bearer({ requireSignature: true })],
    rateLimit: {
      enabled: true,
      storage: 'database' as const,
      modelName: 'app_auth_rate_limits',
    },
  };
}

export function createAuth(env: AuthEnv, pool: Pool) {
  return betterAuth(authOptions(env, pool));
}
