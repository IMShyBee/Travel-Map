import mapPinned from 'lucide/icons/map-pinned.svg?raw';
import './style.css';
import './monet.css';
import { authConfigured, getSession, signIn } from './auth.js';
import { loginErrorMessage } from './auth-errors.js';
import { loadTripState } from './state.js';
import { initializeTripSync } from './sync.js';
import { trips as sampleTrips } from './trip.js';

const app = document.querySelector('#app');
let started = false;

const brand = `<span class="brand-mark auth-brand-mark">${mapPinned}</span><span>旅游星图<small>Trip StarMap</small></span>`;

function renderLoading(message = '正在连接旅行账号…') {
  app.innerHTML = `<main class="auth-page"><div class="auth-loading" role="status"><span class="auth-spinner" aria-hidden="true"></span><p>${message}</p></div></main>`;
}

function renderConfigError() {
  app.innerHTML = `<main class="auth-page"><section class="auth-panel">
    <div class="auth-brand">${brand}</div>
    <span class="eyebrow">CLOUD CONFIGURATION</span>
    <h1>云端尚未配置</h1>
    <p>缺少 Supabase 项目地址或 Publishable Key。请完成环境配置后重新打开页面。</p>
  </section></main>`;
}

function renderLogin() {
  app.innerHTML = `<main class="auth-page"><section class="auth-panel" aria-labelledby="login-title">
    <div class="auth-brand">${brand}</div>
    <span class="eyebrow">PRIVATE TRAVEL SPACE</span>
    <h1 id="login-title">登录旅游星图</h1>
    <p class="auth-intro">使用你的旅行账号，在电脑和手机之间继续同一份计划。</p>
    <form id="login-form" class="auth-form">
      <label>邮箱<input name="email" type="email" autocomplete="username" required autofocus></label>
      <label>密码<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="auth-error" role="alert" hidden></p>
      <button class="primary auth-submit" type="submit">登录</button>
    </form>
    <p class="auth-note">账号由管理员创建，不开放公开注册。</p>
  </section></main>`;

  const form = document.querySelector('#login-form');
  const error = form.querySelector('.auth-error');
  const submit = form.querySelector('[type="submit"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const data = new FormData(form);
    submit.disabled = true;
    submit.textContent = '正在登录…';
    error.hidden = true;
    try {
      const session = await signIn(data.get('email').trim(), data.get('password'));
      await openSession(session);
    } catch (reason) {
      console.error('Supabase sign-in failed', reason);
      error.textContent = loginErrorMessage(reason);
      error.hidden = false;
      submit.disabled = false;
      submit.textContent = '登录';
    }
  });
}

async function openSession(session) {
  if (!session) throw new Error('登录后未取得会话');
  renderLoading('正在读取云端旅行计划…');
  try {
    const state = loadTripState(localStorage, sampleTrips);
    await initializeTripSync({ userId: session.user.id, state });
  } catch { /* the app can still open with its local snapshot */ }
  await startApp();
}

async function startApp() {
  if (started) return;
  started = true;
  renderLoading('正在打开旅行计划…');
  try {
    await import('./main.js');
  } catch {
    started = false;
    app.innerHTML = `<main class="auth-page"><section class="auth-panel">
      <div class="auth-brand">${brand}</div>
      <span class="eyebrow">STARTUP ERROR</span>
      <h1>无法打开旅行计划</h1>
      <p>请刷新页面重试。若问题持续出现，请检查浏览器控制台和云端配置。</p>
    </section></main>`;
  }
}

async function boot() {
  if (!authConfigured) {
    renderConfigError();
    return;
  }
  renderLoading();
  try {
    const session = await getSession();
    if (session) await openSession(session);
    else renderLogin();
  } catch {
    renderLogin();
  }
}

boot();
