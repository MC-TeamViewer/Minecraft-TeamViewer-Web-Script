# 网页脚本构建指南

[返回首页](../README.md)

首次构建前，在仓库根目录执行 `git submodule update --init --recursive`。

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

运行 `task build` 生成可分发的 `build-artifacts/*.user.js`。开发构建输出位于 `dist/`。

脚本内部 DOM、样式和标记使用 `tvr-` 前缀，控制台调试入口为 `window.teamViewRelayDebug`。

### 传输与压缩

- 脚本连接需后端 `1.2.0-alpha.5` 及以上（可靠流 varint 分帧、datagram 无前缀裸载荷的
  门约定），与更早的 alpha 后端不互通。
- WS 使用子协议协商；WebTransport 使用 URL 参数 `?suite=plain|zstd|zstd-dict`，保留显式指定的值。
  自动选择时，字典解码器已就绪则优先 `zstd-dict`，否则优先 `zstd`。协商不增加往返。
- 压缩只用于下行。可靠流连续解压，WebTransport 位置 datagram 逐包解压，字典就绪并确认后才使用字典。

## 协议 / 版本兼容

当前版本基线：

- userscript：`0.5.0`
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
