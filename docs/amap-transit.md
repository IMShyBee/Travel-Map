# 同城公共交通：首次部署

1. 在[高德开放平台控制台](https://console.amap.com/)创建 **Web 服务** 类型 Key。检查基础 LBS 剩余额度及坐标转换、逆地理编码、公交路径规划权限。无需 JS API Key。
2. 打开[Supabase 控制台](https://supabase.com/dashboard)中旅游星图使用的项目，进入 **Edge Functions → Secrets**，添加 `AMAP_WEB_KEY`，值为上一步的 Key。不要加 `VITE_` 前缀，也不要写入代码、聊天或 GitHub Pages。继续使用单账号登录，关闭公开注册。
3. 在同一项目 SQL Editor 新建查询，复制并执行 [限额迁移](../supabase/migrations/20261212000000_transit_budget.sql)。已通过迁移部署过此文件的项目可跳过。
4. 在项目根目录的 PowerShell 运行下面两条命令，把 `PROJECT_REF` 换成 Supabase 项目设置中的 Reference ID。函数使用 `auth.getUser(jwt)` 逐次校验登录身份，兼容新版签名密钥。

```powershell
npx supabase login
npx supabase functions deploy amap-transit --project-ref PROJECT_REF --no-verify-jwt --use-api
```

5. 打开新版网页并登录，在同一天安排南京鸡鸣寺和夫子庙，点击中间「交通方案 → 公共交通」。确认结果中有线路、上下车站；展开其他方案，修改预留时间并点「用于排程」，刷新后应保留分钟数。短距离不请求高德。若接口拒绝请求，请检查密钥类型、权限和控制台配额。

## 请求和预算

每次点击预留 4 次高德请求：1 次批量 GPS 坐标转换、2 次城市识别、1 次同城公交规划。项目共用北京时间自然分钟 20 次、日 500 次、月 10,000 次的高德请求上限，最多分别对应 5、125、2,500 次完整查询。失败也占用本项目预留数，其他应用的调用不在此计数内。实际计费以高德控制台为准。

按[公交路径规划文档](https://lbs.amap.com/api/webservice/guide/api/direction)请求，并按[高德服务协议](https://lbs.amap.com/home/terms)只在本次弹窗中展示返回的方案。出入口、票价和分段时间按可用字段显示。无排程的路段没有指定出发时刻；高德外链按起终点重新算路，可能与弹窗方案不同。跨城、铁路混合方案暂不支持。
