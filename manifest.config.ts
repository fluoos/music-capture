import { defineManifest } from '@crxjs/vite-plugin'

export default defineManifest({
  manifest_version: 3,
  name: '音乐捕获',
  short_name: '音乐捕获',
  description: '捕获浏览器正在播放的音乐（汽水、抖音、QQ音乐、网易云等），支持直链和 MSE 分片，一键下载到本地',
  version: '1.0.0',

  icons: {
    16: 'icons/icon16.png',
    32: 'icons/icon32.png',
    48: 'icons/icon48.png',
    128: 'icons/icon128.png',
  },

  action: {
    default_popup: 'src/popup/index.html',
    default_title: '音乐捕获',
    default_icon: {
      16: 'icons/icon16.png',
      32: 'icons/icon32.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
  },

  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },

  // MAIN world script: patches SourceBuffer & detects DRM at document_start
  // ISOLATED world script: collects metadata & MSE chunks, communicates with background
  content_scripts: [
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    {
      matches: ['<all_urls>'],
      js: ['src/content/interceptor.ts'],
      run_at: 'document_start',
      world: 'MAIN',
      all_frames: false,
    } as any,
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      all_frames: false,
    },
  ],

  permissions: ['downloads', 'storage', 'webRequest', 'tabs', 'activeTab', 'scripting', 'tabCapture', 'offscreen'],
  host_permissions: ['<all_urls>'],
})
