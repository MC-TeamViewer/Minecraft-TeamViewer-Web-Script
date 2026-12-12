# TeamViewRelay 网页地图脚本

一个基于 Vue 3 + Vite 构建的 Tampermonkey 脚本，用于把 TeamViewRelay 后端中的远程玩家、路标和战局信息投影到 squaremap 网页地图。

相关组件：

- [Minecraft-TeamViewer-Backend](https://github.com/MC-TeamViewer/Minecraft-TeamViewer-Backend)：提供 WebSocket 和 WebTransport 根路径入口
- [Minecraft_TeamViewer](https://github.com/MC-TeamViewer/Minecraft_TeamViewer)：负责从 Minecraft 客户端上报团队状态
- [map-nodemc-plugin-blocker](https://github.com/MC-TeamViewer/map-nodemc-plugin-blocker)：可选的 NodeMC 页面屏蔽脚本

## 项目简介

这个脚本运行在浏览器中，连接 TeamViewRelay 后端后，会把同一房间号（`roomCode`）下的状态渲染到 squaremap 页面。

当前主要用途：

- 显示远程玩家投影
- 可分别控制在线与离线玩家的图标和文字；离线玩家可选显示最后出现位置，历史 Tab 可用时会按最后记录的城镇与敌友关系着色，并以半透明样式呈现。离线时间与坐标悬停提示默认关闭，可在显示设置中单独开启；大量历史玩家只会在当前地图视口外扩区域内创建标记，移动或缩放结束后自动刷新
- 显示共享路标、战术标记和战局区块
- 支持从 Mod 剪贴板导入个人城镇敌友档案，并在浏览器本地维护逐玩家标记
- 提供浏览器侧的配置面板、配置导入导出和连接控制

## 适用场景 / 与其他项目关系

- 需要配合 `Minecraft-TeamViewer-Backend` 使用，单独安装脚本不会产生远程投影数据。
- 一般由 `Minecraft_TeamViewer` 上报状态，网页地图脚本负责可视化。
- `map-nodemc-plugin-blocker` 是可选附加脚本，只用于屏蔽 NodeMC 页面上的某些问题扩展。

## 快速开始

1. 安装 Tampermonkey。
2. 安装本脚本。
3. 启动后端 `Minecraft-TeamViewer-Backend`。
4. 打开受支持的 squaremap 页面。
5. 在脚本设置中填写后端地址和房间号（`roomCode`）。
6. 验证地图上是否出现远程玩家、路标或战局区块。

## 安装 / 运行

需要：

- Tampermonkey
- 一个可访问的 TeamViewRelay 后端

当前脚本支持的站点：

- `https://map.nodemc.cc/*`
- `http://map.nodemc.cc/*`
- `https://map.fltown.cn/*`
- `http://map.fltown.cn/*`
- `https://map.simmc.cn/*`
- `http://map.simmc.cn/*`
- `https://map1.nodemc.cc/*`
- `http://map1.nodemc.cc/*`
- `https://texture.simpfun.cn/*`
- `http://texture.simpfun.cn/*`

安装方式有两种。

### 方式一：直接安装现成脚本

仓库内可直接导入的脚本产物：

- `build-artifacts/team-view-relay-web-script-v0.4.20-proto0.7.1.user.js`

也可以自行构建后，导入 `dist/*.user.js`。

### 方式二：本地开发构建

```bash
pnpm install
pnpm dev
pnpm build
```

构建产物位于：

- `dist/*.user.js`

## 配置或使用说明

### 首次接入流程

1. 安装脚本后打开受支持的 squaremap 页面。
2. 打开脚本设置面板。
3. 填写与 Mod 相同的地址，例如 `wss://relay.example.com`。裸域名或 HTTPS 地址（例如
   `https://relay.example.com:8766`）使用 WebTransport，需后端启用并确保 UDP 端口直连可达。
4. 设置房间号（`roomCode`），默认是 `default`。
5. 应用连接设置并等待连接成功。
6. 如果对应房间里已有 Mod 客户端上报状态，应能看到地图投影出现。

当前默认连接地址：

- `ws://127.0.0.1:8765/`

默认使用根路径 `/`，首帧握手识别身份，不自动探测或切换路径。旧后端需显式填写历史兼容（Legacy）路径
`/web-map/ws`（WebSocket）或 `/web-map/wt`（WebTransport）。已保存的路径及自定义代理路径继续有效。
脚本内部 DOM、样式和标记使用 `tvr-` 前缀，控制台调试入口为 `window.teamViewRelayDebug`。

### 传输与压缩

- 脚本连接需后端 `1.2.0-alpha.5` 及以上（可靠流 varint 分帧、datagram 无前缀裸载荷的
  门约定），与更早的 alpha 后端不互通。
- WS 使用子协议协商；WebTransport 使用 URL 参数 `?suite=plain|zstd|zstd-dict`，保留显式指定的值。
  自动选择时，字典解码器已就绪则优先 `zstd-dict`，否则优先 `zstd`。协商不增加往返。
- 压缩只用于下行。可靠流连续解压，WebTransport 位置 datagram 逐包解压，字典就绪并确认后才使用字典。

### 配置面板说明

- 开关类选项通常即时生效，不需要再次点击保存
- 输入框类选项采用手动确认，避免边输入边触发重连
- 连接设置分组使用“应用连接设置”，保存后会触发重连
- 在线玩家与离线玩家的图标、文字独立设置；离线玩家的悬停信息默认关闭
- 地图玩家列表默认只搜索在线玩家。勾选“包括离线”可按玩家名或城镇搜索当前维度的离线记录，点击定位到最后已知位置，不影响地图上的离线图标显示设置。

### 配置导入 / 导出

- 支持导出当前配置为 JSON 文件
- 导入时会校验兼容版本
- 导入后的配置会统一经过归一化处理，缺失字段自动回落默认值，冗余字段自动忽略

### 个人敌友关系

1. 在 Minecraft 中启用 Mod 的“Tab 标签敌我识别”插件，运行 `/town` 或 `/t` 完成采集。
2. 在插件页点击“复制关系档案到 Web”。
3. 打开网页设置的“敌友关系”，点击“从剪贴板导入”，检查预览后替换 Mod 自动档案。

关系只保存在当前浏览器的当前地图来源（origin），不按 TeamViewRelay 房间共享，也不会回传给
Mod。判定优先级为“逐玩家标记 > 位置来源指定 > Mod 自动档案 > 手动标签”；导入新档案只替换上一份 Mod
自动档案，逐玩家标记与手动标签会保留。新版本 Web 不发送玩家标记命令，也不采用房间快照中的
共享 `playerMarks`；这避免不同用户的个人敌友关系互相覆盖。
“判定优先级”中的“接收服务端下发的敌友标记”默认开启。关闭后，在线和离线位置都跳过来源指定的标记，仍按本地规则判定，不影响位置接收。
逐玩家标记的玩家选择器只列出实时 Tab 或实时地图快照中的在线玩家；纯历史 Tab 记录仍用于离线
位置的城镇和敌友关系展示，但不会让“在线玩家”列表随历史数据无限增长。

## 常见问题

### 页面上没有任何投影

- 先确认后端已启动，并且所选传输协议和入口可用
- 再确认 Minecraft Mod 也连接到了同一个后端
- 最后确认双方 `roomCode` 一致

### 安装脚本后页面还是受 NodeMC 扩展影响

- 这个脚本不负责屏蔽 `nodes` 扩展
- 如果你是在 `map.nodemc.cc` 使用，可额外安装 [map-nodemc-plugin-blocker](https://github.com/MC-TeamViewer/map-nodemc-plugin-blocker)

### 连接上了但看不到特定玩家或标记

- 先检查对应玩家是否真的在上报
- 再检查房间号和后端是否一致
- 必要时用后端的 `/snapshot` 接口确认服务端当前状态

## 开发与构建

常用命令：

```bash
pnpm install
pnpm dev
pnpm build
pnpm proto:generate
```

构建前置依赖：

- CI 使用 Node.js 22。pnpm 版本由 `package.json` 的 `packageManager` 指定（当前 `12.3.4`），
  `pnpm/action-setup` 直接读取该字段，不再单独指定版本。
- `pnpm dev` 和 `pnpm build` 会调用 Buf 从锁定的协议子模块生成 TypeScript 代码。
  CI 使用 `bufbuild/buf-action` 的 `setup_only` 模式，固定 Buf `1.50.0`，直接下载对应平台的二进制文件，
  无需查询 GitHub Release API。只安装工具，不向 Buf Schema Registry 发布协议。
- 本地可将 `buf` 加入 `PATH`，或通过 `BUF_BIN` 指定可执行文件，例如：

```bash
GOBIN="$HOME/.local/bin" go install github.com/bufbuild/buf/cmd/buf@v1.50.0
export BUF_BIN="$HOME/.local/bin/buf"
```

关键目录：

- `src/index.ts`：脚本主入口
- `src/network/`：WebSocket、WebTransport 与协议编解码
- `src/ui/`：设置面板与页面交互
- `src/meta.ts`：userscript 与协议元信息
- `src/constants.ts`：默认配置与运行时常量

## 协议 / 版本兼容

当前版本基线：

- userscript：`0.5.0-alpha.9`
- 协议版本：`0.9.2`。逐玩家标记（包括中立）优先于可信位置源指定的敌军关系，没有历史 Tab 的离线位置也适用。清除标记后按当前位置来源重新判定。
- 最低兼容协议版本：`0.6.1`

后端提供 UUID 来源时，在线和离线玩家的地图提示会显示该来源。PRTS 推导的 UUID 标记为「离线名称推导（未核实）」，与位置来源分开显示。旧版数据不显示这一行。

共享 ProtoBuf 协议源位于：

- `third_party/TeamViewRelay-Protocol/proto/teamviewer/v1/teamviewer.proto`
- `third_party/TeamViewRelay-Protocol/proto/teamviewer/door/v1/door.proto`

本地 TS 协议代码生成命令：

```bash
pnpm proto:generate
```

子模块与协议版本：

- 推荐使用 `git clone --recursive`
- 已有仓库可执行 `git submodule update --init --recursive`
- 当前依赖锁定在 `third_party/TeamViewRelay-Protocol` 的指定 commit，不会自动跟随远端更新

升级协议版本的常规流程：

```bash
git -C third_party/TeamViewRelay-Protocol fetch --tags
git -C third_party/TeamViewRelay-Protocol checkout proto/v0.9.2-alpha.1
git add third_party/TeamViewRelay-Protocol
pnpm proto:generate
pnpm build
```
