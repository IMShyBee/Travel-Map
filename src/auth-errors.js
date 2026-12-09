export function loginErrorMessage(error = {}) {
  const code = String(error.code || '').toLowerCase();
  const name = String(error.name || '').toLowerCase();
  const message = String(error.message || '').toLowerCase();

  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return '邮箱或密码不正确。';
  }
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return '账号尚未确认，请在 Supabase 后台完成邮箱确认。';
  }
  if (code === 'invalid_api_key' || message.includes('invalid api key')) {
    return '云端配置无效，请检查 Publishable Key。';
  }
  if (name === 'authretryablefetcherror' || message.includes('failed to fetch') || message.includes('network')) {
    return '无法连接云端，请检查网络后重试。';
  }
  return `登录失败：${error.message || error.code || '未知错误'}`;
}
