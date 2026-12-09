import assert from 'node:assert/strict';
import test from 'node:test';
import { loginErrorMessage } from '../src/auth-errors.js';

test('login errors distinguish credentials, confirmation, configuration and network failures', () => {
  assert.equal(loginErrorMessage({ code: 'invalid_credentials' }), '邮箱或密码不正确。');
  assert.equal(loginErrorMessage({ code: 'email_not_confirmed' }), '账号尚未确认，请在 Supabase 后台完成邮箱确认。');
  assert.equal(loginErrorMessage({ code: 'invalid_api_key' }), '云端配置无效，请检查 Publishable Key。');
  assert.equal(loginErrorMessage({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }), '无法连接云端，请检查网络后重试。');
});

test('unexpected login errors retain a useful message', () => {
  assert.equal(loginErrorMessage({ message: 'Unexpected auth failure' }), '登录失败：Unexpected auth failure');
});
