# X GIF 下载器 / X GIF Downloader

Chrome and Edge (Manifest V3) extension that adds a **Download GIF** button on GIFs and short videos on x.com / twitter.com. Real `.gif` files are saved as-is; MP4s (including the MP4s X uses for GIFs) are converted to animated GIFs **locally in your browser** — nothing is uploaded to any server.

![X GIF 下载器宣传图：扩展名称与「下载 GIF」按钮样式（示意画面，非真实帖子）](docs/promo.png)

> ⚠️ **Status:** End-to-end tested on a local mock page (simulated X DOM) in real Chrome. **Not yet verified on live x.com** (no login was available during development). X’s page structure changes often; please try it yourself after installing.

## 下载

本扩展**尚未上架** [Chrome 网上应用店](https://chrome.google.com/webstore) 或 Edge 加载项，请从 GitHub Releases 下载 zip，解压后用浏览器的「加载已解压的扩展程序」安装。

- 发行页：<https://github.com/sayanget/x-gif-downloader/releases>
- 最新安装包（v1.0.0）：[x-gif-downloader-v1.0.0.zip](https://github.com/sayanget/x-gif-downloader/releases/download/v1.0.0/x-gif-downloader-v1.0.0.zip)（`manifest.json` 在压缩包根目录）

## 安装（加载已解压的扩展程序）

无需构建，`extension/` 目录可直接加载。

**Chrome**：打开 `chrome://extensions` → 右上角开启「开发者模式」→ 点「加载已解压的扩展程序」→ 选择本项目的 `extension` 文件夹。
**Edge**：打开 `edge://extensions` → 左侧开启「开发人员模式」→「加载解压缩的扩展」→ 选择 `extension` 文件夹。
也可解压 Releases 里的 `x-gif-downloader-v1.0.0.zip`（或仓库里的 `extension/`），再选择解压出来的文件夹。

加载后刷新已打开的 X 页面。点击工具栏图标可打开设置。

## 使用

1. 浏览 X，GIF / 短视频（≤60 秒）左上角会出现「下载 GIF」按钮（时间线、推文详情、图片/视频查看器都支持）。
2. 点击按钮：按钮上显示进度（解析中 → 下载视频 xx% → 转换中 xx% → 保存中），完成后浏览器自动下载 `x-<推文ID或媒体ID>-<序号>.gif`。转换中再点一次按钮可取消。
3. 视频超过时长上限时，提示「视频过长，已超过 N 秒上限」，按钮变为「仅转换前 N 秒」，再点一次即可只转换开头部分。
4. 失败时按钮变红并显示中文原因（网络错误、推文受限、源文件过大、浏览器无法解码等），点击可重试。

### 设置（默认值）

| 项 | 默认 | 范围 |
|---|---|---|
| 最大宽度 | 480 px | 320 / 480 / 640 |
| 帧率 | 15 fps | 5–20 |
| 最大时长 | 15 秒 | 1–60 |
| 源视频大小上限 | 50 MB | 1–200 |

## 工作原理

- **检测**：内容脚本用 `MutationObserver`（加 `src`/`poster` 属性监听、`loadedmetadata` 事件和 2.5 秒兜底扫描）发现 `<video>` 与 `.gif` 图片，适配无限滚动。每个媒体元素只对应一个按钮（`WeakMap` 去重，被 React 移除后会补回）；一条推文里的多个视频各有按钮。按钮在 Shadow DOM 中，样式不受 X 影响；在 `window` 捕获阶段拦截对按钮的鼠标/指针/触摸事件并 `stopImmediatePropagation`，不会触发 X 自己的点击（打开灯箱、暂停、跳转）。
- **真 GIF**（`pbs.twimg.com/...gif`）：直接用 `chrome.downloads` 原样下载。
- **MP4 GIF**（`<video src="https://video.twimg.com/tweet_video/….mp4">`）：地址直接可用。
- **普通视频（`blob:`/MSE/HLS，无法 fetch）**：从所在推文 `article` 的状态链接取推文 ID（灯箱里取地址栏 `/status/ID`），后台请求公开接口 `cdn.syndication.twimg.com/tweet-result?id=…&token=…`（无需登录），读取 `mediaDetails[].video_info.variants` 中的 MP4 变体，**选「宽度 ≥ 目标宽度的最低码率」**，都不够宽则选最高码率，兼顾速度与清晰度。这是风险最低的方案：只用公开只读接口，不需要 `webRequest` 等额外权限，也不 hook 页面。一条推文有多个视频（含引用推文）时按 DOM 顺序与接口返回顺序对应。
- **转换**（Service Worker 通过 offscreen 文档执行，不卡标签页）：`fetch` MP4（带大小上限）→ 隐藏 `<video>` 逐帧 seek 抽帧 → canvas 缩放 → 交给 **Web Worker** 里打包的 [gifenc](https://github.com/mattdesr/gifenc)（MIT License, Copyright (c) 2017 Matt DesLauriers）编码。编码策略：先均匀采样 8 帧生成 255 色**全局调色板**（无闪烁、体积小），再逐帧流式编码；帧间未变化像素用透明色，延时按累计取整（避免速度漂移）。结果以 blob URL 交给 `chrome.downloads` 保存；失败时回退 data URL，再失败由页面 `<a download>` 保存。
- **不使用**远程代码、ffmpeg.wasm、wasm，CSP 为 `script-src 'self'`。

### 权限

`downloads`、`storage`、`offscreen`；主机权限：x.com、twitter.com、video.twimg.com、pbs.twimg.com、cdn.syndication.twimg.com。

## 已知限制

- **X 改版**：按钮位置、推文 ID/媒体序号的识别依赖 DOM（`article`、状态链接、`<video>`），X 改动后可能失效，需要调整 `tools/src/content.js`。
- **查询失败的视频**：敏感/受保护/需登录的推文，syndication 接口可能 404 或不含视频，此时只能提示失败（未实现 `webRequest` 嗅探和 `captureStream` 实时录制兜底）。
- **仅 HLS 的视频**没有 MP4 变体则无法转换。
- **时长与体积**：GIF 体积远大于 MP4，15 秒 480px 往往数 MB 到十几 MB；时长越长、宽度越大越慢、越占内存。仅 1 个并发任务。
- **画质**：GIF 最多 256 色，无抖动，渐变和照片类内容会有色带；15fps 在 1/100 秒精度下有轻微误差。
- **解码依赖浏览器**：Chrome/Edge 需支持 H.264（官方版均支持）。
- 无 DRM 视频支持；受 DRM 保护的内容无法转换。
- 按钮仅对 ≤60 秒的视频显示。

## 隐私声明

所有转换都在你的浏览器本地完成，**不使用任何第三方服务器、不上传视频或 GIF、不收集统计数据**。扩展只访问：X 页面本身、`video.twimg.com` / `pbs.twimg.com`（下载媒体文件）和 `cdn.syndication.twimg.com`（X 官方公开接口，仅发送推文 ID 以查询视频地址）。设置保存在浏览器本地 `chrome.storage.local`。

## 开发 / 构建 / 测试

源码在 `tools/src/`，构建产物已提交到 `extension/dist/`。

```bash
cd tools && npm install
npm run icons      # 生成 16/32/48/128 PNG 图标
npm run build      # esbuild 打包到 ../extension/dist
npm run validate   # 校验 manifest 与引用文件
npm run e2e        # 真实 Chrome + 本地 mock X 页面端到端测试（需要 google-chrome、ffmpeg、xvfb）
npm run zip        # 生成安装包 zip
```

仓库已包含较小的 `tools/test/sample.mp4` 与 `tools/test/real.gif`。跑 `npm run e2e` 前请自行生成较长测试视频和本地 TLS 证书（请勿提交私钥）：

```bash
ffmpeg -y -f lavfi -i testsrc=duration=20:size=320x180:rate=30 -c:v libx264 -pix_fmt yuv420p test/long.mp4
mkdir -p test/.certs
openssl req -x509 -newkey rsa:2048 -keyout test/.certs/k.pem -out test/.certs/c.pem -days 365 -nodes -subj /CN=localhost
```

## 许可

本项目以 [MIT](LICENSE) 许可发布，版权所有 © 2026 fan yang。

GIF 编码使用 [gifenc](https://github.com/mattdesr/gifenc)（MIT License, Copyright (c) 2017 Matt DesLauriers）。请保留其版权与许可声明。
