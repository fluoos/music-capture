# 音乐捕获

> Chrome / Edge 音频捕获研究扩展：识别正在播放的曲目，分析浏览器音频来源，支持 MSE 分片重组、歌词导出、MP3 转码和标签页录制。

[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)](https://vuejs.org/)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

音乐捕获是一个基于 Chrome Manifest V3 的浏览器扩展，用于研究网页音乐播放、音频请求识别、MSE 分片流收集、歌词接口捕获和标签页录制等场景。

它适合用于浏览器扩展开发学习、音频流分析实验，以及在用户具备合法授权时进行个人备份。

## 亮点

- 曲目信息识别：自动读取标题、歌手、封面和来源平台。
- 直链音频捕获：检测 MP3、M4A、FLAC、OGG、WAV、AAC、WEBM、OPUS 等音频资源。
- MSE 分片重组：监听 `SourceBuffer.appendBuffer`，收集并合并浏览器播放过程中的音频片段。
- DRM/EME 检测：识别加密媒体环境，并提示使用实时录制作为备选方案。
- 标签页实时录制：通过 `tabCapture` 和 Offscreen Document 保存正在播放的音频。
- MP3 转码：将非 MP3 来源转为 320 kbps MP3，便于跨设备播放。
- 歌词导出：捕获歌词接口或页面歌词，导出 `.lrc`，支持双语歌词。
- 现代扩展架构：Vue 3 + Vite + TypeScript + CRXJS + Manifest V3。

## 快速开始

```bash
npm install
npm run build
```

然后在浏览器中加载扩展：

1. 打开 `chrome://extensions/` 或 `edge://extensions/`。
2. 启用“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择项目生成的 `dist/` 目录。
5. 打开音乐网站并播放歌曲，点击工具栏中的“音乐捕获”图标。

开发模式：

```bash
npm run dev
```

类型检查：

```bash
npm run typecheck
```

## 支持平台

当前包含针对以下平台的元数据和歌词适配：

- 网易云音乐
- QQ 音乐
- 汽水音乐/抖音音乐
- 其他使用标准 `navigator.mediaSession` 或可检测音频链接的网站

实际效果取决于平台播放方式、浏览器权限、音频接口策略、DRM 状态和当前页面结构。

## 工作原理

扩展由四个主要部分组成：

- Popup：Vue 弹窗界面，展示曲目信息、候选音频、下载、转码、歌词和录制按钮。
- Content Script：在页面中读取媒体信息，监听音频元素、MSE 分片和歌词接口。
- Background Service Worker：维护每个标签页的捕获状态，调度下载、歌词获取、转码和录制流程。
- Offscreen Document：承载标签页录制和音频解码/MP3 编码任务。

核心流程：

```text
网页播放音乐
  -> Content Script 捕获元数据、音频来源、MSE 分片和歌词
  -> Background 维护标签页状态并响应 Popup 操作
  -> Popup 展示可用操作
  -> chrome.downloads / Offscreen Document 完成下载、转码或录制
```

## 项目结构

```text
src/background/        MV3 service worker，负责状态管理、下载、录制调度
src/content/           内容脚本，负责页面音频、歌词、元数据捕获
src/offscreen/         Offscreen document，负责标签页录制和 MP3 转码
src/popup/             Vue 弹窗界面
src/shared/            通用类型、文件名、平台适配和歌词工具
scripts/               图标生成脚本
manifest.config.ts     扩展 manifest 配置
vite.config.ts         Vite/CRX 构建配置
```

## 构建产物

`dist/` 是构建产物，不建议提交到源码仓库。需要发布或本地安装时重新生成即可：

```bash
npm run build
```

如果要制作发布包：

```bash
zip -r ai-export-music.zip dist
```

## GitHub Topics

推荐为仓库添加这些 topics，方便被搜索到：

```text
chrome-extension
manifest-v3
vite
vue3
typescript
audio-capture
mse
music
lyrics
mp3
browser-extension
```

## 限制

- DRM 保护内容无法直接下载，只能在合法授权范围内尝试实时录制。
- MSE 分片需要在播放过程中持续收集，播放时间太短可能无法重组完整音频。
- 歌词依赖平台接口或页面内容，不是所有歌曲都能获取。
- 平台页面结构或接口变更后，适配器可能需要更新。
- 扩展能力受浏览器 Manifest V3 权限和安全策略限制。

## 免责声明

本项目仅用于技术研究、个人学习和合法的个人备份场景。使用者应自行确认其行为符合所在地法律法规、音乐平台服务条款以及相关内容的版权授权要求。

本项目不提供、托管、分发任何音乐、歌词或其他受版权保护的内容，也不鼓励绕过 DRM、付费墙、访问控制或平台限制。因使用本项目产生的任何版权、账号、平台条款或法律风险，由使用者自行承担。

本项目与网易云音乐、QQ 音乐、汽水音乐、抖音音乐及其他第三方平台没有任何关联、授权或背书。所有平台名称、商标和内容权益均归其各自权利人所有。

## 许可证

本项目基于 MIT License 开源，详见 `LICENSE`。
