# TeamViewRelay · 网页地图

在已有的 squaremap 网页上看队友位置、共享路标和战局区块。打开「地图玩家列表」，搜名字或城镇，点一下就能把地图移到队友所在的位置。

[下载脚本](https://github.com/MC-TeamViewer/Minecraft-TeamViewer-Web-Script/releases) · [安装 Tampermonkey](https://www.tampermonkey.net/) · [更新日志](CHANGELOG.md)

只看地图的人不用启动 Minecraft。你需要队伍的 **TeamViewRelay 地址和房间号**，以及一个正在向该房间提供数据的[游戏 Mod](https://github.com/MC-TeamViewer/Minecraft_TeamViewer) 或[外部位置源](https://github.com/MC-TeamViewer/TeamViewRelay-Squaremap-Source-Client)。还没有共享服务？由一位队友[部署后端](https://github.com/MC-TeamViewer/Minecraft-TeamViewer-Backend)即可。

## 我的地图能用吗？

`v0.5.1` 默认在以下域名的 HTTP 和 HTTPS 页面运行。先看浏览器地址栏：即使同样使用 squaremap，其他域名也不会自动加载脚本。

- `map.nodemc.cc`、`map1.nodemc.cc`
- `map.fltown.cn`、`map.simmc.cn`、`texture.simpfun.cn`

## 第一次连接

1. 安装 Tampermonkey。在[发布页](https://github.com/MC-TeamViewer/Minecraft-TeamViewer-Web-Script/releases)展开对应版本的 **Assets**，点击以 `.user.js` 结尾的文件，在 Tampermonkey 中确认安装。无需下载源码压缩包。
2. 打开或刷新地图，点击齿轮按钮「打开 TeamViewRelay Overlay 设置」，进入「连接设置」。
3. 填入「服务器 URL」、房间号和默认查看维度。服务器 URL 填队伍的共享服务地址，**不是浏览器地址栏里的地图网址**。
4. 点击「应用连接设置」，回到「概览」检查连接状态。打开「地图玩家列表」，点一个同维度的在线队友，地图应移动到他的位置。

### 可以直接复制 Mod 的地址吗？

新版后端可以共用以下两种地址。请保留协议和端口，把示例域名换成队伍的实际域名。

| Mod 里填的是 | 网页怎么填 |
| --- | --- |
| `wss://relay.example.com` | 原样复制，使用 WebSocket |
| `https://relay.example.com:8766` | 原样复制，浏览器和后端都要支持 WebTransport，且 UDP 可达 |
| `quic://relay.example.com:8767` | 浏览器不能使用裸 QUIC，请向管理员要上述两种地址之一 |
| 以 `/mc-client` 结尾的旧地址 | 旧后端的网页 WebSocket 使用 `/web-map/ws`，WebTransport 使用 `/web-map/wt` |

只填域名会尝试 WebTransport（默认 UDP 443），失败后不会自动切换。默认的 `ws://127.0.0.1:8765/` 只适用于后端在本机的情况。

## 地图上能看到什么？

- **在线队友**：按名字或城镇搜索。地图过于拥挤时，在「显示设置」里分开调整图标和文字。
- **离线玩家**：搜索时勾选「包括离线」，可以定位当前维度的最后已知位置，不必打开全部离线图标。只有数据源提供历史记录时才有结果，半透明标记不代表玩家还在那里。
- **个人敌友关系**：在「敌友关系 → 自定义敌友规则」中直接按玩家原名、Tab 或计分板字段设置阵营并预览结果。也可以[导入 Mod 档案](docs/settings.md#导入-mod-档案)。
- **玩家标签**：在「显示设置 → [玩家名称显示](docs/settings.md#玩家名称显示)」中选择名字前显示的标签。只显示城镇也可以保留按势力判断敌友的规则。

个人标记只保存在当前浏览器的当前地图站点，不会发给房间里的其他人。手动标记优先，包括手动设为中立。换域名或浏览器前，可先[导出设置](docs/settings.md)。

## 地图没有变化？

- **没有齿轮**：检查上面的域名、脚本版本和 Tampermonkey 的站点权限，启用脚本后刷新页面。
- **一直待连接**：确认点过「应用连接设置」。若网络不支持 WebTransport，改用管理员提供的 `wss://` 地址，再点「立即重连」。
- **已连接但列表为空**：核对房间号和维度，请队友确认 Mod 正在同一后端上报。网页本身不会生成玩家数据。
- **列表有人，地图没图标**：点击名字定位，再检查对应的在线或离线图标开关。

[显示和标记设置](docs/settings.md) · [反馈问题](https://github.com/MC-TeamViewer/Minecraft-TeamViewer-Web-Script/issues) · [从源码构建](docs/development.md) · [可选的 NodeMC 扩展屏蔽脚本](https://github.com/MC-TeamViewer/map-nodemc-plugin-blocker)
