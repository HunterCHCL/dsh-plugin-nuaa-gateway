# 通知同学：网关上的 `deepseek-v4.1-flash` 能看图

> 起因：很多人以为校网关只有「文本模型」，截图、报错界面、实验图都得先自己转成文字再贴进去。
> 其实 `deepseek-v4.1-flash` 是原生多模态，图片输入一直开着，只是客户端没声明。

---

## 0. 可直接复制到群里的一段话

```text
【网关模型能看图了】

校网关的 deepseek-v4.1-flash 是原生多模态模型，直接贴图就行，不用再手动描述截图。

• 领 Key：https://agent.nuaa.edu.cn/resource/mymodel （任意网络，不需要校园网）
• 接口：https://token.nuaa.edu.cn/v1 ，模型名 deepseek-v4.1-flash
• 调用时若报 483 / 「仅限校内访问」，连 nuaa.wifi6 或校 VPN 再试

几个实测要点：
1) DSH 用户：把插件更新到 2.7.0+（当前 2.15.0）。2.9.0 起插件还接入了网关的 19 个模型，并新增「NUAA 模型」选择器与思考档位；2.12.0 的右键菜单是「模型选择 / 模型计价 / 模型设置」三页（可本地试算价格、调整默认思考档位与逐模型上下文/输出），2.14.0 的计价页新增本地用量/额度增量驱动的真实单价推断图表与按时段单价表；2.15.0 移除本地试算并加入可记录、可编辑的价格表（不同时段可保存不同单价）。旧版配置里只写了 input: [text]，DSH 会把图片输入关掉，
   表现为「拖图片进去没反应 / 粘贴截图变成空」。
2) 其它客户端（Cherry Studio、ChatBox、OpenAI SDK 等）：只要支持 OpenAI 的 image_url，
   传 data:image/png;base64,... 就能用（已实测）。
3) max_tokens 别给太小。这个模型会先做推理，推理 token 也算在 max_tokens 里；
   给 800 这种小值会被推理吃光，返回的 content 是空串——不是它不支持图片，是你没给它额度。
   建议 ≥ 4000。
4) 别拿 8×8 那种占位小图测。网关会回 400（internal MaaS component 拒绝），
   用真实截图/照片测就行。
```

---

## 1. 三条证据

**证据一：网关自己的模型目录就这么写的。**
`GET /v1/models` 里 `deepseek-v4.1-flash` 的字段：

```json
{
  "id": "deepseek-v4.1-flash",
  "context_window": 1000000,
  "max_tokens": 131072,
  "input_modalities": ["image", "text"],
  "output_modalities": ["text"],
  "input_price": 1,
  "output_price": 4
}
```

**证据二：真实带图请求成功，且 usage 里出现 `image_tokens`。**

```text
prompt_tokens = 439   ← 其中 image_tokens = 407，剩下 32 是文字
completion_tokens = 2551  ← 其中 reasoning_tokens = 2395
finish_reason = stop
```

407 个 image token 全是从那张 1080×608 的图里算出来的，说明图片确实被编码进了上下文，
不是被静默丢弃。

**证据三：它读得出画面细节。**
喂一张《崩坏：星穹铁道》的同人图，它能说出「角色是黑天鹅（Black Swan）、坐在圆桌旁、
身后是巨大的紫色遮阳伞、地面散落紫色花朵、整体哥特/神秘优雅氛围」，
连右下角的水印字样都读出来了。

---

## 2. 在 DSH 里怎么用（插件 2.7.0 起）

`cordis.patch.yml` 的模型声明必须是：

```yaml
models:
  - id: deepseek-v4.1-flash
    name: DeepSeek V4.1 Flash (NUAA)
    contextWindow: 272144   # 网关「输入 + maxTokens」合计硬顶
    maxTokens: 131072       # 留 141072 给输入；DSH 自动压缩约在 7.5 万 token 触发
    input:
      - text
      - image      # ← 少了这行，DSH 会认为模型不收图
```

`input` 是 DSH 用来判断「这个模型能不能收图」的开关。只写 `text` 时，模型选择器里
图片能力是关的，粘贴截图不会报错、但也不会有任何内容进去——最难查的一种失败。

改完 **重启 DSH**（不要让 bundle 在会话进行中热重载，路由会短暂消失并报 `NO_ADAPTER`）。

验证方式：随便截一张图粘进输入框，问「这图里是什么」。DSH 里能正常回答就成了。

---

## 3. 在别的客户端里怎么用

OpenAI 兼容协议，`content` 用数组形式：

```json
{
  "model": "deepseek-v4.1-flash",
  "max_tokens": 4000,
  "messages": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "一句话描述这张图。" },
        {
          "type": "image_url",
          "image_url": { "url": "data:image/png;base64,<BASE64>" }
        }
      ]
    }
  ]
}
```

- `data:` base64 形式**已实测可用**；
- 直接给公网 `https://…` 图片地址这一形式**没有验证过**，校内网关未必去外网取图，
  稳妥起见自己转 base64；
- 图片按 `image_tokens` 计入 prompt tokens 计费（`input_price = 1`），
  一张 1080×608 的截图约 400 tokens，不贵。

---

## 4. 踩过的坑（照抄会省很多时间）

| 现象 | 真实原因 | 处理 |
|---|---|---|
| 拖图片进输入框没反应 / 粘图变空 | 插件 `input` 只写了 `text` | 升到 2.7.0 |
| 有 `usage` 但 `content` 是空串 | `max_tokens` 太小，被 reasoning 吃光 | 调到 ≥ 4000（本例 2551 completion 里 2395 是推理） |
| HTTP 400 `request was rejected by an internal MaaS component` | 图太小（试过 8×8 占位图） | 换真实图片 |
| HTTP 400 `reasoning_effort is invalid or missing` | 传了 `reasoning_effort: 'off'` | `off` 不是合法值；2026-12-14 实测 `deepseek-v4.1-flash` 的合法值为 `none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`ultra`、`max`（错误响应会列出）；关闭思考用 `none` 或 `thinking.type=disabled` |
| HTTP 483 / 一页「仅限校内访问」 | 校外访问，或解析分裂（VPN 刚连上） | 按 `docs/API-KEY-GUIDE.md` 排查，`nuaa_campus_diag` 看三条解析路径 |

---

## 5. 一句话总结

不是「网关偷偷加了多模态」，而是**它一直有，客户端的配置把它关了**。
`input: [text, image]` 这一行就是全部区别。
