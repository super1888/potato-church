# Potato Church 首次生产部署记录

准备工作始于 2026-12-04。2026-12-07 10:03:38（北京时间），Vercel Hobby 的 `potato-church` 首次生产部署进入 `READY`。生产地址已实际返回 HTTP `200`。[生产站点](https://project-2yyhb.vercel.app) · [部署详情](https://vercel.com/super-f41d/potato-church/H8poYpwf8D8gA6NspuFatNMatGd8)

发布源为 `main` 上的 `65fb4ad569a17bd8945204ea425e44300ceabbe9`。构建来自该提交在仓库外的 Git 归档，提交号和分支已写入部署元数据并从 Vercel 读回。正式域名在部署前返回 `404 DEPLOYMENT_NOT_FOUND`，首次发布时自动绑定。当前等待负责人首次登录，以导入三条馆藏。

## 迁移

**通过。** 先按 12 位数字前缀校验并排序，确认版本连续覆盖 `202612010001` 至 `202612010026`。托管库应用前有 0 张业务表且没有迁移历史。在新加坡 Supabase Free 项目的 SQL Editor 中逐序执行同一事务，提交后独立查询迁移历史。

预期和实录均为 26 条。按版本拼接的 SQL 内容校验值与指定提交一致，为 `b83539622b48aff399de689dd294f16a`。数据库目录显示 48 张业务表全部启用 RLS，`anon` 在 `public` 下可直接读取的表或视图数为 0。

## Web 运行角色

已创建并验证 `potato_web`。该角色可以登录，无继承、超级用户、建库、建角色或绕过 RLS 的能力。托管库有 124 条针对该角色的 RLS 策略。匿名数据库角色在 `public` 下可直接读取的表或视图仍为 0。

数据库管理连接及专用 Web 角色在本机均通过 Supabase 官方根证书和主机名验证。初次连接返回 `self-signed certificate in certificate chain`，加载官方根证书后，池化器 0 返回 `(ENOTFOUND) tenant/user postgres.nzlbwjcquxmeqdehllkv not found`。新加坡池化器 1 验证通过。生产 Web 以 `potato_web` 连接同一会话池，TLS `require` 强制加密，服务器证书校验未启用。池化器后端连接在 `pg_stat_ssl` 中显示 `ssl = false`。正式站点健康探测成功执行数据库查询。

运行角色通过业务表读取、OTP 表写入和清理、引用边和复核行锁的回滚测试。使用临时人类账号在事务中验证发表、读回和撤回。事务已回滚，复核仅余原系统账号，临时角色成员关系也已撤销。

首次发表预检返回 `permission denied for function create_s1_work`。修正授权清单生成时漏掉带数字的函数名的问题，补齐原定函数授权后复验通过。以官方系统账号作为人类作者的测试返回 `new row for relation "content_versions" violates check constraint "official_ai_identity"`，随后改用回滚事务中的人类测试账号。

### 授权清单

- `potato_web` 对 `postgres` 数据库授予 `CONNECT`，对 `public` schema 授予 `USAGE`。查询路径为 `pg_catalog, public`。
- `SELECT` 用于 `account_ai_day`, `accounts`, `ai_budget_admins`, `ai_budget_config`, `ai_reservations`, `auth_challenges`, `authoritative_sources`, `content_versions`, `contribution_editors`, `contribution_evidence`, `contribution_review_actions`, `contribution_reviews`, `contribution_standings`, `contributions`, `curation_applications`, `editorial_cases`, `editorial_conflicts`, `editorial_decisions`, `editorial_notice_recipients`, `editorial_reviewers`, `interaction_notices`, `interaction_settings`, `kitchen_claims`, `kitchen_votes`, `kitchen_wishes`, `local_fact_editions`, `operation_intents`, `otp_dispatches`, `profile_works`, `publication_parts`, `publications`, `rank_evidence`, `recipe_media`, `recipe_media_attempt_days`, `recipe_media_deletions`, `recipe_media_grants`, `reference_edges`, `representative_works`, `s7_candidate_versions`, `sentence_grants`, `site_ai_day`, `ticket_export_attempt_days`, `ticket_export_pages`, `ticket_exports`, `use_objects`, `work_agreements`, `work_parts`, `works`。
- `INSERT` 用于 `account_ai_day`, `accounts`, `ai_reservations`, `auth_challenges`, `content_versions`, `contribution_evidence`, `contribution_review_actions`, `contribution_reviews`, `contribution_standings`, `contributions`, `curation_applications`, `editorial_cases`, `editorial_decisions`, `interaction_notices`, `interaction_settings`, `kitchen_claims`, `kitchen_votes`, `kitchen_wishes`, `local_fact_editions`, `operation_intents`, `otp_dispatches`, `profile_works`, `publication_parts`, `publications`, `rank_evidence`, `recipe_media`, `recipe_media_attempt_days`, `recipe_media_deletions`, `recipe_media_grants`, `reference_edges`, `reports`, `representative_works`, `sentence_grants`, `site_ai_day`, `ticket_export_attempt_days`, `ticket_export_pages`, `ticket_exports`, `use_objects`, `work_agreements`, `work_parts`, `works`。
- `UPDATE` 用于 `account_ai_day`, `ai_budget_config`, `ai_reservations`, `auth_challenges`, `contribution_evidence`, `contribution_reviews`, `contribution_standings`, `contributions`, `interaction_settings`, `kitchen_claims`, `kitchen_wishes`, `local_fact_editions`, `operation_intents`, `publications`, `recipe_media`, `recipe_media_attempt_days`, `recipe_media_deletions`, `recipe_media_grants`, `representative_works`, `sentence_grants`, `site_ai_day`, `ticket_export_attempt_days`, `use_objects`, `works`。
- `DELETE` 用于 `auth_challenges`, `otp_dispatches`, `profile_works`, `publication_parts`, `recipe_media`, `recipe_media_deletions`。
- 列级授权为 `SELECT(id)` 用于 `reports`、`UPDATE(nickname, taste)` 用于 `accounts`、`UPDATE(png)` 用于 `ticket_export_pages`。
- `UPDATE(created_at)` 用于 `reference_edges`，`UPDATE(account_id)` 用于 `contribution_editors` 和 `editorial_reviewers`。这些列授权用来持有行锁，RLS 的写入检查禁止实际修改。
- `MAINTAIN` 用于 `editorial_conflicts` 的表级共享锁。
- `EXECUTE` 用于 `apply_s7_contribution(text,uuid,uuid,text,text,uuid,boolean)`, `apply_s7_contribution(uuid,uuid,text,uuid,text,text,uuid)`, `create_s1_work(uuid,uuid,text,text,text,text,text)`, `lock_ticket_fact_sources(uuid,uuid[])`, `resolve_s2_editorial(uuid,uuid,text,text,uuid,boolean,boolean)`, `s7_accept_version(uuid,uuid,text,boolean)`, `s7_apply_item_verdict(uuid,uuid,uuid,text,text,public.contributions,public.contribution_evidence,public.contributions)`, `s7_can_review(uuid,uuid,boolean,uuid)`, `s7_candidate(uuid)`, `s7_canonical(uuid)`, `s7_disputed(uuid,uuid)`, `s7_editorial_conflicted(uuid,uuid[])`, `s7_level(integer,integer)`, `s7_lock()`, `s7_lock_scope(uuid[])`, `s7_merge_destination(uuid)`, `s7_original_version(uuid)`, `s7_recompute(uuid[],text)`, `s7_settle_editorial_takedown(uuid)`, `s7_work_review_items(uuid,uuid)`。

`DATABASE_URL` 已写入 Vercel Production，连接身份为 `potato_web`。

## 私有存储

已创建 `kitchen-photos`。线上 Storage API 读回 `public: false`。实做成品照上传与匿名对象读取**未运行**，等待首次登录后使用应用上传。

首次录入的名称校验未拦住表单中的额外文字，另产生了 `personkitchen-photos`。数据库已确认该桶内有 0 个对象。清理待通过 Supabase Storage 管理端执行。

## Vercel 生产配置

已核对 Vercel CLI 登录和 Hobby 账号范围。Supabase CLI 登录检查未通过，随后按负责人的授权使用已登录的 Supabase 控制台和 TLS 数据库连接。Vercel 确认 Next.js 框架、Production、`READY` 和 `sin1`。先在隔离目录用同一提交执行 `npm run build`，退出码为 0。Webpack 就 `@eloqnt/messages` 发出构建依赖缓存警告，构建和类型检查均完成。

已通过 Vercel CLI 写入 `.env.example` 的 18 项生产运行变量，包括最终生产地址和回跳模式、专用数据库连接、Supabase Auth 及私有 Storage 配置、OAuth 开关、照片和导出限额。`POTATO_SECRET` 和 `CRON_SECRET` 在本机生成后通过标准输入直接写入 Vercel。`POTATO_EDITOR_ID` 留给一次性种子进程。`RESEND_*` 和 `OPENAI_*` 留空。Vercel 关联命令在仓库外生成了临时 OIDC 文件，上传前已删除。

首次设备登录未完成，重新授权后 CLI 可用。最初的生产变量表单校验阻止了保存，浏览器中断原文为 `input_required did not complete within 10 MRTR rounds`、`timed out awaiting tools/call after 300s` 和 `js execution timed out; kernel reset, rerun your request`。本机密钥接收首试返回 `Denied`，修复后完成校验，再通过 CLI 完成写入。

## 登录

- 已核对负责人创建的 GitHub OAuth App。Homepage URL 为 `https://project-2yyhb.vercel.app`，Authorization callback URL 为 `https://nzlbwjcquxmeqdehllkv.supabase.co/auth/v1/callback`。Supabase Auth 的 Site URL 为 `https://project-2yyhb.vercel.app`，精确回跳模式为 `https://project-2yyhb.vercel.app/api/v1/auth/callback[?]state=*`。首次核查提供方曾显示 `DISABLED`。完成凭据配置后，正式应用的登录入口返回 HTTP `303`，向 Supabase 传递带 state 的正式站内回跳，Supabase 返回 HTTP `302` 并指向 `github.com`。等待负责人实际完成登录回跳。
- 正式登录页的 GitHub 按钮可用，Google 按钮禁用。
- 邮箱验证码在取得自有域名并配置 Resend 已验证发件域前不可用于普通访客。SMTP 留空。中文登录页实际显示标题「用邮箱登录」和邮箱输入框。使用保留测试地址请求线上验证码，返回 HTTP `503`、`MAIL_UNAVAILABLE`，没有创建验证码会话。当前前端将这个响应显示为「邮件或登录服务暂时不可用。草稿仍在本机。」浏览器点击后的提示**未运行**，登录页的浏览器控制返回 `js execution timed out; kernel reset, rerun your request`。

## AI

`OPENAI_*` 留空。匿名访问神坛返回 HTTP `200`。双人卡生成和登录后的神坛提问**未运行**，等待可用的 GitHub 登录会话及测试输入。

## 定时任务

| 路径 | 仓库 Cron（UTC） | 北京时间名义排程 |
| --- | --- | --- |
| `/api/v1/health` | `17 3 * * *` | 每天 11:17 |
| `/api/v1/maintenance/exports` | `35 3 * * *` | 每天 11:35 |

Vercel CLI 从生产项目读回两条任务及原定排程。Hobby 按小时精度调度。对正式域名手动请求 `/api/v1/maintenance/exports`，无密钥返回 HTTP `404`，使用 `CRON_SECRET` 返回 HTTP `200` 且 `purgedPages` 为 0。自动调度实跑**未运行**，本次核对注册状态和手动调用。[Vercel Cron 限制](https://vercel.com/i/event-driven-architecture)

## 馆藏种子和盘点

**未运行。** 托管库核对到首发后的 GitHub 用户和站内账号均为 0。等待负责人首次 GitHub 登录生成账号，取得账号 ID 后再执行种子。种子前后的 `npm run contributions:audit` 均待执行和记录。`contributions:backfill` 留待独立审查。

## 线上验收

### 首页星图、中英文和健康

正式 `/` 返回 HTTP `307` 到 `/zh`。未导入种子时，`/zh` 与 `/en` 均返回 HTTP `200`，标题分别为「土豆星图」和「The Potato Atlas」，含有效的中英文互链，两页均展示空馆藏。三条馆藏确认**未运行**，等待种子。2026-12-07 10:04:18（北京时间），`/api/v1/health` 返回 HTTP `200` 和 `status: ok`。

部署机经系统 HTTPS 代理访问正常。绕过代理直连返回 `curl: (28) Failed to connect to project-2yyhb.vercel.app port 443 after 8005 ms: Timeout was reached`。Vercel 项目的另一个生产别名也返回 `curl: (28) Failed to connect to potato-church-super-f41d.vercel.app port 443 after 8003 ms: Timeout was reached`。负责人的浏览器网络待确认。

### GitHub 登录、发表、跨会话读回及撤回

登录入口的 GitHub 跳转已通过。登录回跳、发表歪理、另一会话读回和撤回**未运行**，等待负责人首次线上登录。

### 私有页和匿名读取业务表

无会话访问 `/zh/passport` 及 `/zh/admin/ai-budget` 均返回 HTTP `307` 到 `/zh/login`，并保留原路径。`anon` 查询 `public.works` 返回 `permission denied for table works`，数据库目录核对 `anon` 可读的业务关系数为 0。无凭据的直接 HTTP 查询返回 `401` 和 `No API key found in request`。使用项目匿名凭据查询同表返回 HTTP `401` 及 PostgreSQL 错误码 `42501`。

### 实做成品照及匿名读取对象

**未运行。** 等待负责人登录后登记实做并上传照片，再直接请求私有桶内的实际对象。

### 首路由压缩 JS

空馆藏时，从正式首页抓取浏览器应加载的 6 个外链脚本，其压缩传输体积合计 118,319 B。该统计跳过现代浏览器不加载的 `nomodule` 兼容脚本，内联脚本按 gzip 估算。中文合计 121,076 B、英文合计 120,947 B，均低于 150,000 B。浏览器冷加载和导入种子后的完整星图体积复测均**未运行**，等待浏览器连接及种子。

## 记录同步

生产项目通过 Vercel CLI 关联。GitHub 只承载发布源和部署记录，本次生产版本以 `65fb4ad` 的 Git 归档发布。Git 的 HTTPS 推送预检返回 `fatal: could not read Username for 'https://github.com': terminal prompts disabled`，随后使用本机已有 SSH 身份对同一 `origin` 完成推送预检。

## 免费档限制

Vercel Hobby 适用于个人非商业项目，受该方案的使用额度约束。Cron 上限为每项目 100 个，每个任务每天至多运行一次，执行时间在计划小时内浮动。[Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Vercel Cron 数量上限](https://vercel.com/changelog/cron-jobs-now-support-100-per-project-on-every-plan) · [Vercel Cron 调度精度](https://vercel.com/i/event-driven-architecture)

Supabase Free 每项目包括 500 MB 数据库和 1 GB 文件存储，约一周数据库活动不足时可能暂停。[Supabase 免费额度](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Supabase 项目暂停](https://supabase.com/docs/guides/platform/free-project-pausing)
