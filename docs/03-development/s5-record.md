# M1-S5 · 跨平台 OG、分张票根与撤回一致性

| 日期与版本 | 进度 | 证据 |
|---|---|---|
| 2026-12-02 · 开工基线 `1f579c9` | 03 开发联调与本地自测 | [S5 范围](../02-design/03-delivery-plan.md#s5) · [首路由与生产构建标识](evidence/s5/first-route-js.json) · [操作说明](../../README.md#s5-分享预览与票根导出) |

## 页面、票根与现行许可

| 验收项 | 已实现行为 |
|---|---|
| C01 跨平台分享 | 中英文首页及公开的单作、双人卡和神坛深链提供 Open Graph 与 Twitter Card。标题、摘要、替代文字和 1200×630 PNG 全部使用站方中性馆藏文案、版画、作品类别和回源地址。每次读取查询当前公开投影。私有、撤回、撤展和公开片段已空的神坛详情与 OG 返回 404，数据库暂停时停止供图。 |
| C03 双人合璧与题跋 | 两名表达者分别给同一对象的完整句版授予 `export`。服务端检查选句有据连通，题跋另查其导出许可和全部来源句的 `ai_submit`、`export`。单作作者可在作品页授权并制卡，译文联查原作许可并保留译者与原作者署名。 |
| C04 神坛 | 日常回应与黑话翻译的公开和导出都须选中获准的原问，勾选回答会同步选择原问。已公开的回答深链也保留对照。此前只选择依赖型回答的旧 S4 记录暂时隐藏，主人可以重新明确公开这对原问和回答。独立荐菜或有源科普可以只选回答。私有神坛由主人取图，外部扫码在主动公开前返回 404，之后在同一路径读取获准片段。 |
| C07 撤回 | 下载、HEAD、条件请求、操作回执和同键重放在当前会话下重新验权。撤回卡 A 的 `export` 后，A 的旧图、回执重放和新导出停用。同句卡 B 继续按自己的许可下载。撤回公共来源句的 `display` 后，依赖该原话的票根停供，仍有展示许可的独立接话可读。 |

[需求基线](../01-requirements/04-confirmation.md#代表性验收操作) · [交接核对](../02-design/04-kickoff-check.md#c01) · [制卡版式](../02-design/01-product-design.md#envelopes) · [媒体契约](../02-design/02-technical-design.md#media)

导出复用既有意图登记及供图授权。服务端认领同键意图，读取允许的宿主、句版及授权修订，在内存排版和编码，再于同一事务锁定并复核依赖，把 PNG、分张对应的句版与内容范围、授权及出处修订清单和成功回执一起提交。渲染中撤权时丢弃整组，超期意图的旧执行代数无法再次提交。科普出处恢复后可生成新票根，停用前的旧票根继续停供。[导出服务](../../src/server/exports.ts) · [依赖检查](../../src/server/export-inputs.ts)

取图和回执携带 `Cache-Control: private, no-store`。PNG 与清单同事务写入 PostgreSQL 私有表 `ticket_exports` 与 `ticket_export_pages`，启用 RLS，撤销 `public`、`anon`、`authenticated` 权限。分页图绕过 Next Image。界面说明站外缓存、截图和下载副本的处置范围。迁移从 `202612010016` 开始，升级测试比较了 0015 的既存作品、不可变版本和授权。[迁移](../../supabase/migrations/202612010016_private_exports.sql) · [升级回归](../../tests/s5-exports-upgrade.test.ts)

## 分张、字形与样图

| 包络 | 观察结果 |
|---|---|
| 最短真人单句 | 1 张，保留原句、署名、虚构戳和来源二维码。[单句票根](evidence/s5/single-1.png) |
| 两位表达者与一条题跋 | 1 张，两段真人署名清楚，题跋段显著标为 AI 生成，页底保留整组 AI 提示。[合璧票根](evidence/s5/duo-1.png) |
| 恰超 1 张 | 加入一个完整步骤后得到 2 张，第二张从该步骤开始。另测单一长步骤只在句子边界拆为续段，保持顺序和署名。[尺寸、分张与解码](../../tests/s5-render.test.ts) |
| 恰满 4 张 | 生产浏览器用 12 项材料、12 个步骤及 40 字符中英混排署名，依次下载四张并逐张解码。中英文版式另由模块测试逐张解码。[封面](evidence/s5/recipe-1.png) · [第 2 张](evidence/s5/recipe-2.png) · [第 3 张](evidence/s5/recipe-3.png) · [第 4 张](evidence/s5/recipe-4.png) |
| 超 4 张 | 追加第 13 步返回 `422 EXPORT_ENVELOPE`，定位超出的片段。键盘勾选「节选」并去掉完整第 13 步后生成四张，逐张验证标识和二维码。[390px 节选界面](evidence/s5/recipe-selection-390.png) |
| 私有荐菜 | 实际私有下载样本有「AI 生成」「AI 条件荐菜（待实做）」及整组 AI 提示。二维码回源在生产包测试中走完私有、主动公开、单独撤回导出权三段流程。[荐菜封面](evidence/s5/shrine-1.png) · [荐菜续卡](evidence/s5/shrine-2.png) |

字体来自仓内 SIL OFL 子集。同一套字形数据用于测量和绘制，先留出票根、署名、身份戳与二维码的空间，再按完整选段排版。相纸外壳微倾，题面、正文、材料步骤、票根和二维码保持水平。逐张 PNG 核验 1200×1600、无 EXIF/GPS 和设备时刻标签。模块样图使用保留示例域名，生产浏览器样图的二维码指向当次测试运行的回环地址。[字体清单](../../src/server/fonts/NOTICE.md) · [票根渲染](../../src/server/ticket-render.ts)

中英文 OG 样图各为 1200×630，分别为 112,422 B 和 110,904 B。模块检查中英全类别和长域名的实际编码字节，生产浏览器以 Twitter、Facebook 爬虫标识检查 HTML `<head>` 及来源页当前可见性。更新可撤回正文和署名后比对 OG 字节，预览像素完全相同。[中文神坛 OG](evidence/s5/og-zh.png) · [英文首页 OG](evidence/s5/og-en.png)

## 自测与交接

本机为 Node.js 24.22.2、Next.js 15.5.29、PostgreSQL 17.12、Chromium 158.0.8127.38。生产构建以 `next start` 在回环地址运行，数据库集群独立创建，OTP、AI 和爬虫采用本地可重复测试环境。核对 320、390 和 1280 CSS px 横向溢出、减弱动效、键盘选段和下载、真实 PNG 与 QR 解码、数据库暂停、新旧授权和并发回执。生产追踪清单包含两条渲染路由所需字库和版画，客户端 JS 未检出制卡运行库或字库。[浏览器分享用例](../../tests/browser/s5-sharing.spec.ts) · [PostgreSQL 并发与授权用例](../../tests/s5-exports.test.ts) · [各语言首路由测量](evidence/s5/first-route-js.json)

构建 `pV9VnJimdCZQfAy-W2gqv` 的中文首路由为 120,489 B，英文为 120,293 B，均低于 150,000 B。外链脚本取实际压缩传输字节，内联脚本取 gzip 估算，另检查了 55 个客户端 JS 产物。[逐文件测量](evidence/s5/first-route-js.json)

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| `npm test` | 97 项通过 · 0 失败 · 0 跳过 |
| `npm run test:browser` | 28 项通过 · 0 失败 · 0 跳过 |

本轮完成 03 仓内自测。真实社交平台缓存刷新、线上 CDN 和托管角色配置、真机相机扫码及读屏留待对应环境独立验收。[验收责任](../02-design/03-delivery-plan.md#交付顺序与验收责任) · [实测边界](../02-design/04-kickoff-check.md#readiness)
