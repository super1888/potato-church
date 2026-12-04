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

### 本地体验 S2

在两个独立的浏览器会话用不同邮箱登录。甲发表一件作品后，将来源页发给乙。乙可接原话、评论、附议、提出有理由的反例或加上自己的话转发。回到甲的来源页可以看到乙的本地词、署名与所接版本。作者在来源页可发表改版，或分别关闭后续接龙与新互动提醒。举报和编辑通知仍可用。

从有关联的两位作者的原句试排双人卡。将试排地址交给另一位作者，各自确认每句在这一张卡上的站内展示、导出或 AI 提交许可。在两人的私有预览中，仍有源站展示许可的候选句会列出原话与署名。组卡者从双方各选至少一句，选句之间有有效引用关系，且每句均获本卡展示许可后，可公开分享。进入「隐私与作品权利」可核对每一项许可、查看影响范围、按句／对象／用途撤回，或提交查询与删除申请。整卡撤回或撤展后，双方仍可从「打开档案」撤回本人的剩余授权。题跋在 S3 按两位表达者的许可生成。双方的制卡许可可用于 S5 票根导出。

### S3 双人题跋与预算管理

在双人卡管理页，两位作者分别为本人原句开启「提交给土豆神」。任一参与者可各选至少一句及题跋语言。成功后，题跋进入私有试排，附有「AI 生成」标识。组卡者在公开选句区选齐来源并勾选题跋，即为本卡签发官方展示许可。导出许可单独管理。生成新试排后，原公开版本持续可读，直至组卡者重新公开。真人原句的撤回会影响所依赖题跋的展示与导出。

**首次配置。** 迁移初始化个人上限为每日 15 次，全站调用开关关闭。用受控维护连接将已核实的管理员账号 UUID（本人登录后可从同源的 `/api/v1/auth/session` 查看）登记到 `public.ai_budget_admins(account_id)`。例如在维护端用参数化语句 `INSERT INTO public.ai_budget_admins(account_id) VALUES ($1)` 任命，撤职时按同一账号删除。日常 Web 角色可读名单和读写预算配置，无名单写权限。预算管理身份与编辑复核身份分别任命。

管理员登录后打开 `/zh/admin/ai-budget` 或 `/en/admin/ai-budget`。填写部署的精确模型名、个人次数、全站每日 Token 与金额、输入／输出两项单价及单次最坏输入／输出 Token，保存时校验配置修订。金额用整数微美元，单价用每百万 Token 的微美元。一次最坏费用为输入与输出分别乘单价、求和再除以一百万，向上取整到一微美元。服务端按配置预留最坏值，成功后按实际用量结算。UTC 00:00 开启新的日账本，跨日返回仍结入预留日。

**本地演练。** `npm run dev` 使用官方 SDK 和确定性本地协议桩，模型名为 `potato-local`。下面是仅供本地的完整配置，可保存为工作区外的 `budget-local.json`，也可把相同数值填入管理页。

```json
{
  "model_id": "potato-local", "enabled": true, "account_daily_limit": 15,
  "site_token_limit": "1000000", "site_cost_limit_micros": "1000000",
  "input_price_micros_per_million": "1000000", "output_price_micros_per_million": "2000000",
  "max_input_tokens": 8192, "max_output_tokens": 2048
}
```

在可信终端配置 `POTATO_ADMIN_ID` 为已任命账号。启动本地服务时，CLI 可读取同一台机器的本地连接配置。托管维护端另需 `DATABASE_URL` 与服务端使用的 `POTATO_SECRET`。先用 `show` 读取当前修订，修改时用该修订及新生成的 UUID 意图键替换示例参数。更新允许仅传变更字段。核对同一次写入结果时沿用原参数和原键。

```sh
node --import tsx scripts/ai-budget.ts show
node --import tsx scripts/ai-budget.ts set EXPECTED_REVISION INTENT_UUID /path/to/budget-local.json
node --import tsx scripts/ai-budget.ts disable EXPECTED_REVISION INTENT_UUID
```

**真实模型。** 在服务器配置 `OPENAI_BASE_URL`（HTTPS Chat Completions API 根地址）、`OPENAI_API_KEY` 和 `OPENAI_MODEL`。启用前核实目标模型和供应商的实际计费口径，包含消息封装、隐藏开销、输出上限及用量回执。用供应商能保证的最坏计费输入和输出设置上界，并核对项目的供应商侧消费限制。模型与价目不符、任一必要上界或费率为零、无法确认最坏费用时保持熔断。配置修改立即约束新请求，尚未派送的旧配置预留在派送前释放，已派送的调用保留原日与费率。

**异常回执。** 个人次数用尽返回 429，题跋面板按浏览器时区显示恢复时刻。站级熔断返回 503，真人卡可照常发布。已派送但超时、用量存疑或回执缺失时，操作进入 `reconciling`，保留该次及最坏预算。维护者可按 `ai_reservations.operation_id` 查询预留日、状态、最坏预算及可用的供应商回执编号，并与上游账单核对。同意图重试、查询及刷新均复用原请求。仓内不自动退款或重新派送结果不明的付费调用。

### S4 独立土豆神坛

从首页进入「土豆神坛」，或打开 `/zh/shrine`、`/en/shrine`。登录后可选日常回应、黑话翻译、条件卜菜或有源科普。保存提问后，在私有档案勾选「允许将这条提问提交给 AI」并点击生成。题跋与神坛共享同一份 UTC 日额度及全站预算。在「我的神坛档案」可以重开历史会话。遇到上游回执待对账，可保留原回执，再用剩余额度发起新的请求。

**试做一次两人荐菜。** 选择「条件卜菜」，填入土豆、一口平底锅、30 分钟、2 人。回答列出用量、耗时和步骤，带「AI 条件荐菜（待实做）」戳记。缺项可先补齐。独立荐菜和受控科普可只勾选回答后公开，提问和私人署名留在本人的档案里。黑话译文和日常回应须连同已获相应用途许可的原问一起公开或导出。站内展示和制卡导出分别授权，可在会话或「隐私与作品权利」撤回。公开来源页按当前许可提供内容。

**维护科普出处。** 科普回答逐条关联受控出处库的主张、语种和具体页面。Web 运行角色对 `public.authoritative_sources` 只需 `SELECT`。维护者通过单独的数据库连接核实链接与支持范围，在下列命令中替换 `SOURCE_ID`。停用后，依赖该出处的科普回答随即停止展示。新增或更正采用新的来源 ID 及顺序迁移。[出处种子](supabase/migrations/202612010015_shrine_sources.sql)

```sh
node --import tsx scripts/shrine-sources.ts list
node --import tsx scripts/shrine-sources.ts retire SOURCE_ID
node --import tsx scripts/shrine-sources.ts restore SOURCE_ID
```

### S5 分享预览与票根导出

把公开作品的 `/{locale}/works/{workId}` 发到社交平台，爬虫可获取 1200×630、最多 500,000 B 的中性馆藏版画。中英文首页也提供同规格预览。标题、简介、替代文字和图面使用站方文案，来源页按当前许可显示内容。配置首方 `APP_ORIGIN` 后，元数据与二维码会指向该域名。已有公开引用关系的单作撤回后，来源页显示「来源已撤回」和仍有独立展示许可的接话，省去社交分享元数据。该作品的 OG 和票根下载返回 404。私有宿主、撤展作品与公开片段已空的神坛，其来源页和 OG 均返回 404。数据库不可用时暂停供图。

登录后，在单作来源页、双人卡试排页或本人的神坛管理页使用「导出票根」。先为相应语句授予本对象的导出许可，再勾选完整片段并生成预览。双人卡需两方分别授权，含题跋时还需原输入句的 AI 提交许可。神坛的独立荐菜或有源回答可在私有状态制卡，只公开某条回答也可保留原问私密。读者扫描私有卡会得到 404；作者主动公开后，同一二维码即可打开当前来源。

票根每张 1200×1600，逐页显示内容范围、署名、身份戳和来源二维码。长片段优先按原句续排，单句超出一张时按行续排。若整组选有 AI，会在每页提示，并在相应段落旁标识。超过四张时可分享来源页。有可改选的完整步骤或片段时，也可勾选「标明『节选』」后缩小范围。每张都有可用键盘操作的下载按钮。撤权后本站停止提供相关文件。社交平台按渠道刷新缓存，截图和已下载文件由持有人保管。

`POST /api/v1/exports` 接收 `workId`、`useObjectId`、对象的 `expectedRevision`（也可传 `If-Match`）、`sentenceVersionIds`、`locale`、`template: "museum-ticket"` 和 `excerpt`。提交需当前会话、同源请求及 `Idempotency-Key`，重试沿用同键。显式节选可传入界面列出的完整 `blockIds`。成功回执列出本人可访问的分页路径。服务端每次读取、重放和下载都联查当前授权，图片和字体仅在 Node 处理。[开发自测与样本](docs/03-development/s5-record.md)

**配额和保留期。** `POTATO_EXPORT_DAILY_LIMIT` 默认按 UTC 认领日为每账号合计保留 20 次成功或进行中的导出。`POTATO_EXPORT_DAILY_ATTEMPTS` 默认为每日 60 次执行，计入失败和过期接管。同键回执重放复用原记录。任一额度用完时返回 `429 EXPORT_DAILY_LIMIT`，响应包含 `resetAt` 和 `Retry-After`，界面以浏览器本地时间显示下次可试的时刻。`POTATO_EXPORT_RETENTION_DAYS` 默认为 7 个 24 小时，从成卡时起算。三个配置均使用正整数。到期后保留导出和分页清单，清除 PNG。来源和授权仍有效时，过期下载及回执返回 `410 EXPORT_EXPIRED`，用户可重新生成。读取时发现撤权、撤回或依赖修订变化，也会清除整组旧 PNG。

**升级和清理。** 在维护窗口排空旧版导出请求，顺序应用迁移再启动新版应用。0016 的历史票根按旧租约记录估算过去的保留期，0018 用当天已登记的导出意图回填最低已知尝试数。在 Vercel 的服务端变量配置随机 `CRON_SECRET`，Vercel 每日 03:35 UTC 为 `/api/v1/maintenance/exports` 带上 Bearer 密钥，清理无人读取的到期 PNG。在仓库根目录也可运行 `npm run exports:cleanup`，使用维护端 `DATABASE_URL` 或运行中的本地库配置，重复执行会报告当次清除的页数。[保留期迁移](supabase/migrations/202612010017_ticket_export_lifecycle.sql) · [尝试计数迁移](supabase/migrations/202612010018_ticket_export_attempts.sql)

**处理账号删除。** 从 `npm run rights:inbox` 核对已受理的本人删除申请及 `account_id`，使用维护连接按该账号执行站内数据删除流程。删除其操作意图、业务账号或已确定应删除的使用对象时，相关票根清单和分页行由外键级联删除。将相应的作品、授权等其他业务数据按其依赖顺序处理，再移除登录身份。核验 `ticket_exports` 按该 `account_id` 查为零行，相关导出 ID 在 `ticket_export_pages` 也为零行后结案。

本地生产浏览器测试准备了带 12 项原料、12 个步骤和 40 字符署名的授权实做样本。字库随 Node 制卡路由打包。[结构样本](tests/browser/s5-recipe.spec.ts) · [字库来源与许可](src/server/fonts/NOTICE.md)

### S6 厨房真菜物证

从「厨房」或 `/{locale}/kitchen` 进入菜谱列表和实做表单。登录后填写菜名、署名、份量、耗时、原料与用量、步骤和成品记录，确认展示后发表。填写的量制原样保留。作者从来源页选「修改实做」发表新版本，通过「实做历史版本」回查旧做法。

可从原题或已公开的土豆神荐菜选择「登记这个题目的实做」，指明复现细节或借梗改做的理由。来源页并列当前有展示权的实做，成品可返回所接版号。也可从原题的「不信除非端上来」投想看的菜、领取题目并交回自己的实做。已交回的版本同时出现在意愿题下。票数表达想看，领题记录作者本人参与的题目。S7 的回算可读取受限的 `kitchen_reproduction_evidence`，其中保留作者、原作、复做版本、引用理由、用量和步骤。

**意愿题。** 来源当前页列出仍有展示权的旧版意愿题，题面链接返回固定版号，成品页可定位原题。每账号在同一作品下默认可创建 3 条，可用 `POTATO_WISHES_PER_WORK` 调整。限额累计跨版、已撤回和已处置的题，超限返回 `429 WISH_CREATION_LIMIT`。给已有题投票不计入限额。来源作者关闭接话后，已有可见题仍可投票，新建题、领题和交回暂停。只有创建者能直接撤回自己的题。题面经撤回、复核隐藏或失去来源版号展示权后显示占位，已有票和领题记录保留，未交回的领题暂停，已交回实做继续按各自的展示授权供给。没有作者记录的旧题保留原票和领题，可走举报和独立复核。 [意愿题与复核迁移](supabase/migrations/202612010021_kitchen_wish_review.sql)

**本地上传与人工核对。** 在已发表的实做页选择单张 JPEG、PNG 或 WebP，输入上限 4 MiB、2,000 万像素、最长边 8192 像素。独立进程重编码为最长边不超过 1600 像素的 JPEG。先在作者私有预览查看脱敏副本。由上传者在授予展示或导出权限前检查画面中门牌、可识别人脸、证件和其他个人信息，并确认已有相应许可。发现问题时，由作者先裁掉这些区域或换图，再上传并检查。读者可从实做页举报违规内容。展示和进入票根需分别授权，使用「撤回成品照」可停止两个用途。发布文字与上传照片分开，成品照使用个人实做身份。

**上传配额。** `POTATO_PHOTOS_PER_VERSION` 默认允许同一实做版保留 6 张成品照，在途上传暂占槽位。版本满时返回 `409 PHOTO_VERSION_LIMIT`。历史版本已存在的成品照计入其版本上限。每账号的 `POTATO_PHOTO_DAILY_ATTEMPTS` 默认为每 UTC 日 30 次，自 `0022` 开始记账。通过会话与实做归属检查的请求，包含超字节、解码、槽位或存储失败，都计入当天的尝试。可识别的同键回执重放复用已有记录，过期接管算一次新尝试。用完后返回 `429 PHOTO_DAILY_LIMIT`、UTC 午夜的 `resetAt` 与 `Retry-After`，页面显示按浏览器时区换算的时间。三项厨房配额均使用正整数。

**托管存储。** 在维护窗口停新上传并排空在途处理，顺序应用 `0018` 至 `0022`，再启用新版应用。使用现有新加坡 Supabase 项目的私有桶 `kitchen-photos`，或用 `POTATO_MEDIA_BUCKET` 指定该项目中的私有桶。桶内存脱敏 JPEG，PostgreSQL 保存对象键、版本和授权清单。把 `SUPABASE_STORAGE_SERVICE_KEY`（服务端 `service_role` JWT）放进 Node 托管环境的密钥设置。客户端经同源 `/api/v1/media` 上传和取图，应用上传前会核对桶的私有状态。本地运行器在各自数据目录使用 `media` 私有文件夹。含照片的 PNG 票根沿用 S5 的配额与 7 天保留期。 [私有媒体迁移](supabase/migrations/202612010020_private_recipe_media.sql)

**照片撤回与清理。** 撤回单张照片或整件实做时先提交停供状态和待删键，再尝试删除私有文件。失败的键留在 `recipe_media_deletions` 供重试。改版立即停供旧版照片的公开地址及其票根，旧版照片从被取代起保留 30 天作者私有预览，之后停供并进入清理。升级时已有的历史照片从迁移时起算 30 天，已撤回的照片立即待删。每日维护入口分批清理超期旧照、废弃中间结果和已排队的对象。维护者可通过下面的受保护入口补跑，直到对应的待删键移除。处理中断的对象留两分钟让在途写入结束，定时任务遇到暂时无法删除的对象会保留记录。 [照片清理迁移](supabase/migrations/202612010022_recipe_media_lifecycle.sql)

```sh
curl --fail-with-body --header "Authorization: Bearer $CRON_SECRET" "$APP_ORIGIN/api/v1/maintenance/exports"
```

**处理账号或作品删除。** 按权利申请确认删除范围后，维护者记录相关照片的 `object_key` 用于结案核验，再按已有外键顺序删除待处理的业务数据。删除版本、使用对象、上传意图或账号而触发照片行级联时，数据库在同一事务登记对象键。确认 `recipe_media` 已清除相应行，通过受保护入口处理待删键，然后核验队列记录和私有桶中的 `<object_key>.jpg` 均已移除再结案。本地使用相同的队列和文件适配。 [S6 回归记录](docs/03-development/s6-record.md)

### S7 豆籍、地方风物与贡献复核

从页脚「投稿地方风物」提交主张、权威出处的机构和标题、HTTPS 地址及对应章节或文号。投稿在核验前为私有。授权编辑在 `/{locale}/contribution-reviews` 登记该版本、核对出处并核定后，版本才公开。已公开条目可提议有源增补或更正，保留所接版号和双方署名。作者可提交自己条目的新版，既有版本按当时的授权回查。

从「我的豆籍」进入 `/{locale}/passport/{id}`。本人可编辑公开昵称与口味，逐项选入已公开作品，并查看两本账及证据、复核原因和下一阶差额。复做或有源增补证据先获核定时，豆籍显示代表作等待原作基础项核定。两项齐备后自动计入。公众可见昵称、称号、口味和主动列出的作品。Lv.8 起可提交专题策划申请，资格在提交时按当前阶位核对。已进入账本复核的申诉或举报在独立裁决前保留上次核定结果，冻结争议项的新奖励。

**指定核定人和独立复核人。** 负责人先取得各人的站内账号 ID，确认独立复核人可处理测试作者的案件，再由维护连接登记。普通核定角色为 `contribution_editors`。例如先把以下占位符替换为已登记在 `accounts` 的账号 UUID。

```sql
insert into public.contribution_editors(account_id,available)
values ('EDITOR_ACCOUNT_ID',true)
on conflict(account_id) do update set available=excluded.available;

insert into public.editorial_reviewers(account_id,available)
values ('REVIEWER_ACCOUNT_ID',true)
on conflict(account_id) do update set available=excluded.available;

insert into public.editorial_conflicts(reviewer_id,author_id)
values ('REVIEWER_ACCOUNT_ID','RELATED_AUTHOR_ID')
on conflict do nothing;
```

有已知利益关系时用最后一条登记回避关系。停任将对应名单中的 `available` 设为 `false`。独立复核人登录同一处理入口，只看到符合资格的案件。贡献编辑可提议精选，经另一名无利益关联的独立复核人通过后，精选和代表作才生效。有权编辑可核定复做和有源增补。没有符合条件的人选时保持暂挂。 [开工前置条件](docs/02-design/04-kickoff-check.md#readiness)

**争议额度与结案。** 每账号每 UTC 日最多新开 10 个账本争议。普通作品举报照常保存并返回 201 和内容举报编号。同一账号就同一作品同时只开一个作品级争议，回执中的 `disputeIds` 可核对案号。额度用完时回执给出 `disputeSkipped: "quota"` 和 UTC `disputeResetAt`，说明本次受理了内容举报，账本争议未开启。直接榜项举报和申诉也用这 10 个名额，新开超限时返回 `429 CONTRIBUTION_DISPUTE_LIMIT` 和 UTC `resetAt`。已有同项未结案可继续取回。

独立复核人在作品级争议中选择「裁决范围」，可逐项处理基础项、代表作和证据，再单独结清作品争议。同项或同一作品的同类举报可一并结清，系统对每个案号分别检查复核权限并保留理由。独立撤展同时撤回相应精选证据，本人可在豆籍查看决定原因并申诉。

**盘点与回算。** 从 `0022` 顺序应用 `0023`、`0024`、`0025`、`0026`。在仓库根目录将维护连接放入 `DATABASE_URL` 后运行如下命令。本地也可先启动 `npm run dev`，两条命令默认使用该本地库。

```sh
npm run contributions:audit
npm run contributions:backfill
```

盘点以只读事务输出各方向候选、缺项候选、未归档旧证据和待审数量。可用只读维护角色运行。回算分批登记候选，按正式旧精选决定及同一结算入口回算合格项。重复运行会报告本次新登记数量，旧证据保留。馆藏种子的精选继续用于星图，贡献侧显示待审。其余候选由编辑从核定队列逐项处理。 [S7 返查与自测](docs/03-development/s7-record.md)

## 编辑处置与独立复核

理由普通但完整的歪理可以发表。与前文有具体关系、增加观察或解释的作品可精选。事实收录另需支持该主张的权威出处，S1 的精选始终保留「虚构歪理」身份。涉及真实政治、冒犯真实宗教、人身攻击、未经授权公开的私聊或无依据医疗功效时，可按当前版本撤展并说明原因。公开网页、API 与精选列表同步停止展示该作品及其译文。

维护端用以下命令提交精选、要求改写或撤展提议。将 `WORK_ID`、`VERSION_ID` 替换为来源 API 给出的作品和原文版本标识，`INTENT_UUID` 为新意图键（可用 `uuidgen` 生成）。对应规则、具体原因与原版绑定。成功后得到受理编号并进入 `pending_independent_review`。重复同一次操作时沿用原参数和意图键。

```sh
node --import tsx scripts/editorial.ts feature WORK_ID VERSION_ID INTENT_UUID "具体的新观察与精选理由"
node --import tsx scripts/editorial.ts rewrite WORK_ID VERSION_ID INTENT_UUID "请补上与所接命题的具体关系"
node --import tsx scripts/editorial.ts takedown WORK_ID VERSION_ID INTENT_UUID "说明触及的内容规则和可改写处"
node --import tsx scripts/editorial.ts queue
```

`queue` 供指定维护者查看待复核提议和举报。部署负责人用受限数据库管理连接在 `editorial_reviewers(account_id,available)` 登记真实获授权的复核人，在 `editorial_conflicts(reviewer_id,author_id)` 维护已知利益关系。单独配置复核人的维护端 `POTATO_EDITOR_ID`。本地默认馆员可提出申请；初始复核名单为空。测试使用临时身份演练授权、回避与恢复。

意愿题举报在 `queue` 中带有题目 ID、题面和所接版号。维护者用举报回执的 `REPORT_ID` 提议隐藏题面。通过后只隐藏该题，来源作品和有独立展示权的成品继续可读。题目创建者、举报者等相关人员参与回避检查，裁决保存在同一复核队列。

```sh
node --import tsx scripts/editorial.ts wish-takedown REPORT_ID INTENT_UUID "说明题面涉及的内容规则"
node --import tsx scripts/editorial.ts resolve CASE_ID approved INTENT_UUID
node --import tsx scripts/editorial.ts resolve CASE_ID dismissed INTENT_UUID
```

裁决时再次核对复核人资格、提议人、作品表达者、利益关系和当前版本。无合适人选时保持暂挂，原处理状态继续有效。通过的改写请求将原因送达作者，原作仍可阅读；撤展后两端按现权隐藏受影响的语句。双人卡按裁决当时的公开选句通知卡主与对应表达者。收件人可从权利页提交针对该决定的独立复核申请，维护者用 `npm run rights:inbox` 按编号受理。真实处理人、利益申报与用户资料保留期限由部署负责人落实。

生产适配使用服务端 `DATABASE_URL` 连接新加坡 Supabase 的 PostgreSQL，使用 Auth API 请求与验证邮件验证码。应用配置见 [.env.example](.env.example)，数据库迁移在 [supabase/migrations](supabase/migrations)。部署前按已批准地区配置真实自有域名、TLS 数据库连接、至少 32 字节随机应用密钥和获准的编辑账号。仅在受控的服务器环境应用迁移，并用 `POTATO_EDITOR_ID` 和 `npm run db:seed` 初始化站方作品。

### 生产数据库角色与 OAuth 回调

业务、逐句授权、互动、举报和复核表均启用 RLS。迁移没有为普通访问者建立策略。仅授予普通连接角色表级 `SELECT` 时，查询可能成功返回零行；写入也会受 RLS 限制。服务端 `DATABASE_URL` 使用专属的登录角色。按处理器需要授予 `USAGE ON SCHEMA public`、必需表的读写权限及所调用函数的 `EXECUTE`。建作、翻译、编辑提议与独立裁决函数使用 `SECURITY INVOKER`，底层表同样按调用者权限执行。

优先为运行角色在所需表上显式配置适用的 RLS 策略。使用现有零策略迁移时，受控服务器连接须通过表 owner 权限（未启用 `FORCE ROW LEVEL SECURITY`）或专用 `BYPASSRLS` 角色访问这些表；`BYPASSRLS` 仍须取得对应的对象权限。后者将逐用户访问判断交给 Node 路由，必须保持会话、归属和每次授权的校验。迁移角色、日常 Web 角色和编辑 CLI 角色分别配置。Web 可写获准的接话、授权、互动及举报，对 `editorial_decisions` 与 `editorial_notice_recipients` 仅需读取本人通知与复核对象。组卡及发布会以 `FOR SHARE` 锁定入选的有效引用边，服务端角色在 `reference_edges` 上还需至少一列的 UPDATE 权限以取得行锁。审核表的写入及 `resolve_s2_editorial` 的 EXECUTE 仅授予受控维护端。复核连接须能在核定时锁定利益关系表。维护连接与任命复核人的权限由负责人单独管理。对 `auth_challenges` 与 `otp_dispatches`，按仓内 OTP 流程授予服务端所需读写权限。浏览器角色 `anon`、`authenticated` 保持迁移中已撤销的权限。上线前须用实际运行角色验证可见的种子作品、OTP 表读写及发表撤回闭环。[业务迁移](supabase/migrations)

S5 Web 角色对 `ticket_exports`、`ticket_export_pages` 需 `SELECT, INSERT`，并需分页的列级 `UPDATE(png)` 以清除到期或失权的像素。对 `ticket_export_attempt_days` 需 `SELECT, INSERT, UPDATE`。清理命令的维护连接需读取到期时间及相应分页，并更新 `png` 列。两种连接均需对应 RLS 策略或上述角色能力。Web 角色对 `public.lock_ticket_fact_sources(uuid,uuid[])` 需 `EXECUTE`，对权威来源表需 `SELECT`。

S6 Web 角色需读写 `kitchen_wishes`、`kitchen_votes`、`kitchen_claims`、`recipe_media`、`recipe_media_grants`。上传需要 `recipe_media_attempt_days` 的 `SELECT, INSERT, UPDATE`。撤回和清理需要 `recipe_media_deletions` 的 `SELECT, INSERT, UPDATE, DELETE`，清理还需删除已废弃的照片行。处理账号或作品删除的维护连接需有触发器写入待删表的权限。编辑连接需可读取、处理意愿题举报和题目状态，并获 `request_kitchen_wish_review` 的 `EXECUTE`。编辑撤展实做时同样需要相应照片状态与待删表的写入权限。边和不可变版本沿用站内已有写入权限。S7 的受限证据读取角色按需获 `SELECT` 和对应底层表访问权。私有桶的对象读写只在 Node 服务端处理。

S7 受控 Web 连接需读取编辑、复核及利益关系名单、S7 候选视图和账本。处理投稿、登记、申诉和裁决时按各表用途配置读写。Web 裁决调用七参数 `resolve_s2_editorial`，作品级争议的逐项裁决另调用对应的 `apply_s7_contribution` 重载，并通过 `s7_work_review_items` 读取本人可裁决的账本项。独立通过精选时还需写入 `editorial_cases` 和 `editorial_decisions`。旧维护端保留三参数调用，精选和撤展通过同一结算入口，需相应的表权限及 S7 结算函数的执行权限。编辑任命和利益冲突表的写权限仅授予指定维护者。只读盘点连接仅需盘点函数、候选视图及其底层数据的读权限。公开豆籍经 Node 投影主动选择的作品，浏览器角色保持迁移中的撤权。 [S7-R2 数据库迁移](supabase/migrations/202612010026_s7_work_disputes_and_rank_gate.sql)

Google/GitHub 控制台的回调指向 Supabase 项目的 `https://<project-ref>.supabase.co/auth/v1/callback`。Supabase Auth 的 Site URL 使用 `APP_ORIGIN`，Redirect URLs 添加 `POTATO_OAUTH_REDIRECT_PATTERN` 的完整值，例如 `https://your-domain.example/api/v1/auth/callback[?]state=*`，替换实际自有域名。这里的 `[?]` 匹配字面问号，`*` 匹配每次生成的 state。本站回跳后通过短时 HttpOnly Cookie 校验 state 与 PKCE，再恢复获准的站内路径。GoTrue 也会接受与 Site URL 同源的回跳，应用仍须独立校验返回路径。部署时将配置同步到托管项目，再按提供方启用相应应用开关。[Supabase Auth 配置](supabase/config.toml)

Supabase Auth 的 [SMTP 配置](supabase/config.toml) 与[双语邮件模板](supabase/templates/otp.html)使用 Resend 经验证的发件域。按域名实际记录完成 SPF、DKIM、DMARC。本地模式只监听环回地址。Vercel 的 [计算区域和每日探活](vercel.json) 已在仓库配置。真实邮件投递、域名和跨境网络在 04 验收时验证。

[01 需求总入口](docs/01-requirements.md) · [02 方案设计与规划](docs/02-design.md) · [03 S1 自测](docs/03-development/s1-record.md) · [03 S2 自测](docs/03-development/s2-record.md) · [03 S3 自测](docs/03-development/s3-record.md) · [03 S4 自测](docs/03-development/s4-record.md) · [03 S5 自测](docs/03-development/s5-record.md) · [03 S6 自测](docs/03-development/s6-record.md) · [03 S7 自测](docs/03-development/s7-record.md) · [灵感与样例附录](docs/ideas.md)
