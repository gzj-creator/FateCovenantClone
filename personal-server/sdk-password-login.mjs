import fs from 'node:fs';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveVerifier = promisify(scrypt);

export function loadSdkPasswordLogin(filePath, accountForRole, nickname) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw new Error('SDK password login configuration is unreadable');
  }
  if (record?.version !== 1 || typeof record.loginCode !== 'string' || !/^[a-zA-Z0-9]{6,50}$/.test(record.loginCode)
      || typeof record.accountId !== 'string' || !record.accountId || record.accountId.length > 512
      || !Number.isSafeInteger(record.roleId) || record.roleId <= 0
      || typeof record.salt !== 'string' || !/^[0-9a-f]{32}$/.test(record.salt)
      || typeof record.verifier !== 'string' || !/^[0-9a-f]{64}$/.test(record.verifier)) {
    throw new Error('SDK password login configuration is invalid');
  }
  const salt = Buffer.from(record.salt, 'hex');
  const verifier = Buffer.from(record.verifier, 'hex');
  let pending = 0;
  return async (loginCode, passwordMd5, onReject) => {
    const reject = reason => {
      onReject?.(reason);
      return null;
    };
    if (loginCode !== record.loginCode) return reject('login_code_mismatch');
    if (typeof passwordMd5 !== 'string' || !/^[0-9a-f]{32}$/i.test(passwordMd5)) return reject('invalid_password_digest');
    if (pending >= 2) return reject('verifier_busy');
    pending++;
    try {
      const candidate = await deriveVerifier(Buffer.from(passwordMd5, 'hex'), salt, verifier.length);
      if (!timingSafeEqual(candidate, verifier)) return reject('password_mismatch');
      if (accountForRole(record.roleId)?.accountId !== record.accountId) return reject('role_binding_mismatch');
      return { userId: record.accountId, loginCode, nickname };
    } finally {
      pending--;
    }
  };
}
