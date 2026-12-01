# 土豆神教

**简单。快乐。土豆。**

地球有坑，土豆也有坑，所以地球是土豆。土豆神教是一个可以一起胡说、一起下厨、也可以约同好吃一顿饭的虚构土豆世界。对外分享时，它也叫「土豆物证档案馆」或「豆门」。

项目由个人业余开发维护，主形态是面向全球用户的响应式 Web 网站。支持中文、英文等多语言，兼顾桌面和手机浏览器，作品卡可跨平台分享。微信小程序是远期可选渠道。

- **歪理造梗与接龙。** 写一句自己的土豆歪理，或接住朋友的上一句。
- **土豆神互动。** 向官方 AI 角色土豆神讲讲心情、翻译一句黑话，或按手头条件卜一道菜。生成内容与含这些内容的导出分享卡显著标明 AI 生成。
- **厨房真菜物证。** 有人说「饺子是捏出了褶的土豆」，有人包出一盘土豆馅饺子，还留下了下次可以照做的食谱。
- **土豆地球。** 从家乡叫法和品种看到一家店的位置和招牌土豆菜。读到一种吃法，也可以拿它给另一个地方出题。

每块内容都能独立读完、玩完或用完。真有来历时，原梗、实做和地方故事能互相找到对方。

**以豆会友**在符合准入条件的公开地图 POI 上运行。可以到现场埋豆、挖豆，留下零金钱的善意签与隐藏吃法推荐卡，或者参加三人成局的豆友自发公共餐厅局。现场定位只用于当次距离校验。基础模式没有预付，拼锅到店正常点单。门店桌位确认和门店核销是远期可选扩展。

「爱吃土豆的人心地善良」是豆门的待人约定。送礼无需回报，接话无需交换私人联系方式，赴约者随时可以无责离开。

## 本地运行 S1

使用 Node.js 22.12 及以上版本。在项目根目录运行 `npm ci && npm run dev`，打开命令输出中的 `http://127.0.0.1:3000/zh` 或 `/en`。首次启动会初始化独立的本地 PostgreSQL、应用迁移并载入三件中英馆藏。下次启动沿用 `.local/museum`；测试另起临时数据库。

从星图进入「写一张物证卡」，填写对象、共同点、结论和署名。请求验证码后，用同一浏览器打开登录页的「本机测试收件箱」，回填六位码。确认恢复的草稿并同意展示后发表。作者可在来源页撤回公开展示，查询或删除申请可从「隐私与作品权利」提交。维护者在另一终端运行 `npm run rights:inbox` 查看受理编号与账号，核对身份后按申请处理。

| 本地命令 | 用途 |
|---|---|
| `npm run db:pause` / `npm run db:resume` | 保持本地 Web 运行，停止或重启它的独立数据库。断库期间打开星图查看馆务兜底页，仍可本地试排。 |
| `npm test` | 以独立的真实 PostgreSQL 测试 OTP、授权、幂等和质量证据。 |
| `npm run build && npm run preview` | 启动生产构建及本地数据库。 |
| `npm run build && npm run test:browser` | 以生产包执行真实 Chromium 走查；使用已安装的 Chrome，或先运行 `npx playwright install chromium`。 |
| `npm run typecheck` | 核查 TypeScript 契约。 |

每日探活请求 `GET /api/v1/health`。在 Vercel Runtime Logs 按 `database_health` 搜索并按时间倒序查看最近结果。本地可用 `mkdir -p .local && npm run dev | rg --line-buffered '"event":"database_health"' | tee -a .local/health.log` 只留存探活记录，随后运行 `tail -1 .local/health.log`。记录含 UTC 检查时刻、耗时和状态，失败时另含连接或查询阶段。成功返回 200；超时（`timeout`）和其他不可用（`unavailable`）均返回 503。数据库暂停期间仍向运行日志写入结果。线上可回查时长取决于托管日志保留期。

### 编辑精选与撤展

维护者在运行本地档案馆的机器上执行下列命令。线上须由有权限的维护者在受控服务端指定 `DATABASE_URL` 与授权编辑的 `POTATO_EDITOR_ID`。本地可用内置馆员账号。网页投稿只能发表作品，编辑决定单独办理。

```sh
node --import tsx scripts/editorial.ts feature WORK_ID ORIGINAL_VERSION_ID INTENT_UUID "给出具体的新观察与精选理由"
node --import tsx scripts/editorial.ts takedown WORK_ID ORIGINAL_VERSION_ID INTENT_UUID "向作者说明触及哪项红线及哪些地方可改写"
```

从作品来源页的 `/api/v1/works/WORK_ID` 响应读取 `data.originalVersionId`，替换上面的作品与原文版本标识。每个决定使用一个新 UUID 作为意图键（可运行 `uuidgen`）。结果不明时用相同参数和意图键重试，返回原决定编号。版本变化需重新查看原文。作者或利益相关编辑应交另一名获授权且无利益冲突的编辑处理。

理由普通但完整的歪理可以发表。与前文有具体关系、增加观察或解释的作品可精选。事实收录另需支持该主张的权威出处，S1 的精选始终保留「虚构歪理」身份。涉及真实政治、冒犯真实宗教、人身攻击、未经授权公开的私聊或无依据医疗功效时，可按当前版本撤展并说明原因。公开网页、API 与精选列表同步停止展示该作品及其译文。

作者登录「隐私与作品权利」可查看自己的作品编号、版本和撤展原因，点击「申请独立复核」取得受理编号。维护者用 `npm run rights:inbox` 查到关联决定编号，交无利益冲突的授权人复核。提交申请后作品继续保持撤展。

生产适配使用服务端 `DATABASE_URL` 连接新加坡 Supabase 的 PostgreSQL，使用 Auth API 请求与验证邮件验证码。应用配置见 [.env.example](.env.example)，数据库迁移在 [supabase/migrations](supabase/migrations)。部署前按已批准地区配置真实自有域名、TLS 数据库连接、至少 32 字节随机应用密钥和获准的编辑账号。仅在受控的服务器环境应用迁移，并用 `POTATO_EDITOR_ID` 和 `npm run db:seed` 初始化站方作品。

### 生产数据库角色与 OAuth 回调

迁移 `0001` 和 `0003` 为业务表与编辑决定表启用了 RLS，并且没有为普通访问者建立策略。仅授予普通连接角色表级 `SELECT` 时，查询可能成功返回零行；写入也会受 RLS 限制。服务端 `DATABASE_URL` 使用专属的登录角色。按处理器需要授予 `USAGE ON SCHEMA public`、必需表的读写权限及所调用函数的 `EXECUTE`。三个建作、翻译与编辑函数使用 `SECURITY INVOKER`，底层表同样按调用者权限执行。

优先为运行角色在所需表上显式配置适用的 RLS 策略。使用现有零策略迁移时，受控服务器连接须通过表 owner 权限（未启用 `FORCE ROW LEVEL SECURITY`）或专用 `BYPASSRLS` 角色访问这些表；`BYPASSRLS` 仍须取得对应的对象权限。后者将逐用户访问判断交给 Node 路由，必须保持会话、归属和每次授权的校验。迁移角色、日常 Web 角色和编辑 CLI 角色分别配置。对 `editorial_decisions` 表，Web 仅需读取作者通知与复核对象，编辑决定的写权限交给维护端。对 `auth_challenges` 与 `otp_dispatches`，按仓内 OTP 流程授予服务端所需读写权限。浏览器角色 `anon`、`authenticated` 保持迁移中已撤销的权限。上线前须用实际运行角色验证可见的种子作品、OTP 表读写及发表撤回闭环。[业务迁移](supabase/migrations)

Google/GitHub 控制台的回调指向 Supabase 项目的 `https://<project-ref>.supabase.co/auth/v1/callback`。Supabase Auth 的 Site URL 使用 `APP_ORIGIN`，Redirect URLs 添加 `POTATO_OAUTH_REDIRECT_PATTERN` 的完整值，例如 `https://your-domain.example/api/v1/auth/callback[?]state=*`，替换实际自有域名。这里的 `[?]` 匹配字面问号，`*` 匹配每次生成的 state。本站回跳后通过短时 HttpOnly Cookie 校验 state 与 PKCE，再恢复获准的站内路径。GoTrue 也会接受与 Site URL 同源的回跳，应用仍须独立校验返回路径。部署时将配置同步到托管项目，再按提供方启用相应应用开关。[Supabase Auth 配置](supabase/config.toml)

Supabase Auth 的 [SMTP 配置](supabase/config.toml) 与[双语邮件模板](supabase/templates/otp.html)使用 Resend 经验证的发件域。按域名实际记录完成 SPF、DKIM、DMARC。本地模式只监听环回地址。Vercel 的 [计算区域和每日探活](vercel.json) 已在仓库配置。真实邮件投递、域名和跨境网络在 04 验收时验证。

[01 需求总入口](docs/01-requirements.md) · [02 方案设计与规划](docs/02-design.md) · [03 S1 本地自测记录](docs/03-development/s1-record.md) · [灵感与样例附录](docs/ideas.md)
