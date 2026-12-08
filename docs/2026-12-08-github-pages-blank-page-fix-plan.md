# 旅游星图：GitHub Pages 空白页修复计划

- 状态：问题已定位，尚未实施
- 日期：2026-12-08
- 保存位置：项目 `docs/` 目录

## 现象

打开 `https://imshybee.github.io/Travel-Map/` 时浏览器标签能显示页面标题「旅游星图 | Trip StarMap」，但正文完全空白。同一份代码用 `npm run dev` 在本地打开一切正常。

## 原因分析

### 1. Pages 发布的是源码，不是构建产物

- 仓库根目录的 `index.html` 引用 `/src/main.js`，依赖需要在 Vite 中解析。
- GitHub Pages 只做静态托管，不会执行 `npm run build`。
- 浏览器直接加载 `src/main.js` 时，`import L from 'leaflet'` 这类裸模块导入无法解析，脚本报错，`#app` 保持为空。
- `dist/` 写在 `.gitignore` 中，因此从未进入仓库。

### 2. 子路径部署缺少 `base`

- 站点地址带仓库名子路径 `/Travel-Map/`。
- Vite 默认 `base: '/'`，构建产物会指向 `imshybee.github.io/assets/...` 而非 `/Travel-Map/assets/...`，即使上传构建产物也会 404。
- CSS 中的 `url('/kyoto.jpg')` 同样需要按 `base` 重写。

### 3. 本地最新改动尚未上传

- 本地 HEAD 与 `origin/main` 一致，停在 12.07 的提交。
- 本地工作区仍有大量未提交改动，包括 `src/cover.js`、`src/schedule.js`、`src/transport.js` 等新模块。
- 因此线上运行的即使修复部署方式，也只是 12.07 的旧版本。

### 4. 高德底图在静态托管下需要额外配置

- 本地开发通过 `vite.config.js` 的 `/_AMapService/` 代理注入 `AMAP_SECURITY_JS_CODE`。
- 静态站点没有该代理，需设置 `VITE_AMAP_WEB_KEY` 与 `VITE_AMAP_SERVICE_HOST`（指向自建代理）后才能启用高德底图。
- 缺少 Key 时应用会降级到 OpenStreetMap 底图，不影响页面正常渲染。

## 实施清单

### 第一步：修正构建路径

- [ ] 在 `vite.config.js` 增加 `base: '/Travel-Map/'`。
- [ ] 本地执行 `npm run build`，确认 `dist/index.html` 中的 JS/CSS 指向 `/Travel-Map/assets/...`。
- [ ] 确认构建后的 CSS 中京都封面图为 `/Travel-Map/kyoto.jpg`。

### 第二步：加入 GitHub Actions 自动部署

- [ ] 新增 `.github/workflows/deploy.yml`：
  - `push` 到 `main` 与手动触发时运行。
  - 依次执行 `actions/checkout`、`actions/setup-node`（Node 22）、`npm ci`、`npm run build`。
  - 通过 `actions/configure-pages`、`actions/upload-pages-artifact` 上传 `dist`。
  - 通过 `actions/deploy-pages` 发布。
  - 权限包含 `contents: read`、`pages: write`、`id-token: write`。
- [ ] 在仓库 Settings → Pages 中把 Source 从「Deploy from a branch」切换为「GitHub Actions」。
- [ ] 等待工作流完成后打开线上地址，确认页面正常渲染。

### 第三步：同步本地最新内容

- [ ] 确认本地未提交改动可以运行：`npm test` 与 `npm run build` 通过。
- [ ] 按功能分组提交并推送到 `main`，避免把无关文件混入同一提交。
- [ ] 推送后检查 Actions 是否自动重新构建并发布。

### 第四步：处理高德底图（可选）

- [ ] 若无自建代理，保持不配置 `VITE_AMAP_WEB_KEY`，线上使用 OpenStreetMap 底图。
- [ ] 若需要高德底图，搭建代理服务并设置 `VITE_AMAP_SERVICE_HOST`。
- [ ] 将 `VITE_AMAP_WEB_KEY` 写入仓库 Secrets 或 Actions 环境变量，供构建时注入。

## 验收标准

- 线上首页不再空白，能看到行程面板与地图。
- 浏览器开发者工具中无 404 资源与模块解析报错。
- 刷新后数据仍能读取本地缓存。
- 推送 `main` 后 Pages 自动更新，无需手动上传 `dist`。

## 备选方案

若暂时不使用 GitHub Actions，可在本地构建后把 `dist` 内容发布到 `gh-pages` 分支，并在 Pages 设置中选择该分支。缺点是每次更新都需手动构建推送，且仍需第一步的 `base` 配置。

## 注意事项

- 当前工作区存在未提交改动，实施前不要用重置或强制检出覆盖这些内容。
- 首次启用 Actions 部署时，Pages 的 Source 必须切换为「GitHub Actions」，否则工作流产物不会生效。
