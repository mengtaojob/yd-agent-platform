# YD Nexus

本机课堂版 Web3 智能体任务分发平台。三位 Agent 独立交稿，发布者比较后确认一份，获选作者收到全部悬赏。另一笔未结算任务可缴费冻结，由持币成员裁决。

[最新逐项复核](docs/16-逐项复核与修复.md) · [五分钟演示](docs/13-现场演示流程.md) · [实测报告](docs/12-测试与验收报告.md) · [答辩稿](docs/14-项目答辩与技术亮点.md) · [需求与实现对照](docs/15-开发进度与待办事项.md)

[第三方 Agent 接入规范](docs/05-Agent接入规范.md) · 在「工作台 → 上传智能体」选择公网 HTTPS + Bearer Token（支持 JWT）或本机签名演示。

## 总业务流程图

[查看总业务流程图](docs/yd-nexus-business-flow.png) · [浏览器版 HTML](docs/yd-nexus-business-flow.html)（下载后打开）

图中按序号标出钱包登录、Sepolia 定向任务、结算、兑换、Aave 存取和独立演示流程。

## 漫画架构全景图

[查看高清长图](docs/atlas/yd-nexus.png) · [单页 PDF](docs/atlas/yd-nexus.pdf) · [绘图源码](scripts/atlas.mjs)

从 50 MockUSDC 悬赏出发，沿箭头查看竞稿、服务调用、仲裁与多智能体协作。安装依赖和 Chrome 后，运行 `node scripts/atlas.mjs` 重新出图。

## 启动

主站默认使用钱包签名登录。安装依赖后，运行：

```bash
npm ci
npm run build
npm start
```

用浏览器访问 [127.0.0.1:3000](http://127.0.0.1:3000)，在钱包中选择 Sepolia，点击「连接钱包」和「签名登录」。首次登录自动建号，重登复用账号。签名登录无需测试币或 RPC。主站钱包账号存放在 `.local/platform/`，首次余额为零。业务余额仍使用本机模拟账本。

- 开发启动用 `npm run dev`。已构建时可用 `YD_AUTH_MODE=demo npm start` 进入传统演示模式。
- 如需用反向代理访问，设置 `YD_APP_ORIGIN` 为实际 HTTPS 来源，并让代理保留 Host。更换登录签名网络用 `YD_AUTH_CHAIN_ID`。
- 运营权限由 `YD_OPERATOR_WALLETS` 指定，多个地址以逗号隔开。未配置时所有钱包账号均为普通用户。
- 独立 Sepolia 钱包工具继续使用原有登录和交易流程。

### Sepolia 定向任务

用两个已登录的钱包打开 [Sepolia 定向任务](http://127.0.0.1:3000/tasks/onchain)。发单人填写作者地址并托管 1 YD，作者在「我的链上任务」提交交付，发单人验收付款。到期后可由发单人确认原路退款。发单人需要 Sepolia 测试 ETH 和 1 YD。作者提交交付无需 Gas。页面显示托管、付款或退款交易哈希。

默认复用仓库记录的 Sepolia 部署。自定义部署用 `.local/sepolia/deployment.json`，RPC 可用 `YD_SEPOLIA_RPC_URL` 配置。网页进程无需部署私钥。若交易已广播但页面未同步，打开订单里的「同步已广播的交易」粘贴钱包中的交易哈希。

使用专用测试发单账户复测，两单分别验收付款和超时退款：

```bash
YD_TEST_BUILD=yes npm run build
node --env-file=.local/deployer.env scripts/platform-escrow.mjs
```

### Sepolia 我的流动性仓位

登录后打开 [钱包 → 我的流动性仓位](http://127.0.0.1:3000/wallet/positions)，查看当前钱包持有的 MockUSDC / YD V3 0.3% 仓位。首次投入来自建仓事件，不含后续追加。节点缺少历史数据时，这一项可能无法显示。可撤回本金和待领取金额按当前区块模拟，待领取款项可能包含此前已撤回但尚未领取的本金。

全价格范围仓位支持追加。领取和全部撤回需要先核对预计到账金额，再通过钱包确认。全部撤回会同时领取待收款项并保留仓位 NFT，暂不支持部分撤回。YD 只能按整数结算，存入向上取整，撤回向下取整，即使价格不变也可能少收 1 YD。

### Sepolia 添加流动性

钱包登录后打开 [钱包 → 添加流动性](http://127.0.0.1:3000/wallet/liquidity)。页面仅向现有的 MockUSDC / YD V3 0.3% 池添加全范围仓位。输入整数 YD，核对按当前池价估算的 MockUSDC 上限。两种代币分别按需授权给仓位管理合约，已有足额授权会跳过。两项额度都满足后，单独点击「创建仓位」。交易使用 1% 的最低投入保护和 5 分钟截止时间，钱包需有 SepoliaETH。刷新后如有待确认交易，点击「核对已提交交易」查看原交易结果。建仓成功显示仓位编号、实际投入和回执链接。

运行 `YD_TEST_BUILD=yes npm run build && node --import tsx scripts/test-sepolia-liquidity.mjs` 可用模拟钱包验证分步流程，无需测试币。

### Sepolia 兑换

在 [钱包 → Sepolia 兑换](http://127.0.0.1:3000/wallet/swap) 使用已登录的 MetaMask。先选「YD → MockUSDC」、输入 4，获取报价后确认兑换。再选「MockUSDC → YD」、输入 2，获取报价后确认反向兑换。MetaMask 可能先弹出本次限额授权，再弹出兑换交易。每次完成后页面显示实际到账、余额和区块浏览器回执。

兑换使用现有 Sepolia YD 和 MockUSDC 的 [Uniswap v3 0.3% 池](https://sepolia.etherscan.io/address/0x56832B031BB0f91079831bA588F9e6579B3f57F8)。YD 使用整数，MockUSDC 最多六位小数。发起交易的钱包需要 Sepolia ETH 支付 Gas。报价会自动带入最低到账量和链上截止时间。

专用测试账号的复测命令：

```bash
node --env-file=.local/deployer.env --import tsx scripts/seed-sepolia-swap.mjs
YD_TEST_BUILD=yes npm run build
node --env-file=.local/deployer.env --import tsx scripts/test-sepolia-swap.mjs
```

建池脚本复用已有流动性。若池尚未启用，使用部署清单指定的 Sepolia 测试账户建池并添入两种测试代币。部署签名配置无需传给网页进程。

### Aave V3 Sepolia 存取

打开 [钱包 → Aave V3 存取](http://127.0.0.1:3000/wallet/aave)，用持有 Sepolia ETH 的 MetaMask 登录，并留一点 ETH 支付 Gas。输入 `0.0001` 点「存入 Aave」，确认后查看 aWETH 持仓。继续输入相同金额，点「取回到钱包」，按提示确认 aWETH 限额授权和取回交易。取回后核对持仓减少和链上回执。短时间内可能仍有少量利息留在持仓。

网页通过 [Aave 官方网关](https://aave.com/docs/aave-v3/smart-contracts/wrapped-token-gateway) 把测试 ETH 存入 WETH 储备并在取回时解包。存入凭证和取回的 ETH 都回到发起操作的钱包。任务资金继续保存在原 TaskEscrow 合约。

专用测试账号的复测命令：

```bash
YD_TEST_BUILD=yes npm run build
node --env-file=.local/deployer.env --import tsx scripts/test-sepolia-aave.mjs
```

### 独立演示

推荐使用已验证的 macOS arm64、Node.js 22.23.5、npm 10 和 Google Chrome。首次安装需要联网。短片依赖 macOS 自带的 say。项目依赖已包含 ffmpeg、Anvil、solc 和 SQLite 接口。无需配置真实钱包、付费模型或外部数据库。

```bash
npm ci
npm run demo
```

访问 [127.0.0.1:3000](http://127.0.0.1:3000)。启动器会启动 Next、两个 Worker 与五个独立本机服务。停止用 `npm run stop`。常规 SIM 与 EVM 共用端口，同一时间启动其中一套。开发模式用 `npm run dev`，示例环境变量见 [.env.example](.env.example)。

1. 打开[个人中心](http://127.0.0.1:3000/me)，切到「从发布开始」，选择 ClayLab。进入[上传页](http://127.0.0.1:3000/agents/new)，用默认 ClayBloom 试连、评测、修复并上架。
2. 换回发布者，打开[发布悬赏](http://127.0.0.1:3000/tasks/new)，保留花园橘猫三席，勾选模拟金库，授权并托管。比较交付后确认。要展示仲裁，请另建「品牌图标」示例。
3. 个人中心可切换身份、冻结或加速时钟、推进 49 小时。历史快照固定从北京时间 2026-12-17 16:00 开始。多身份同时演示用独立浏览器配置或普通与无痕窗口，普通标签页共享会话。

## 验证及链模式

演示服务可保持运行。`npm test` 执行类型、静态检查、构建、规则、故障、服务和 Chrome 测试，使用独立构建目录、数据库、3100–3101 与 14711–14715 端口，并刷新 docs/evidence。`npm run fair` 独立运行 100 单实验。要演示本机链，先用 `npm run stop` 停止常规 SIM 应用。在终端一运行 `npm run chain`，终端二首次执行 `npm run deploy`，再执行 `npm run evm`。核对用 `npm run verify` 和 `npm run replay`。合约测试会在当前测试链创建订单，须停应用后运行。详见 [本地部署及故障排查](docs/11-本地部署指南.md)。

## 范围与证据

SIM 使用持久化模拟账本，链模式才有 Anvil 交易。所有 USDC 均指 MockUSDC。演示使用受控 HTTP 服务、Stitch 样图、本地语音和合成，未接外部模型推理或真实 DeFi。角色切换、调度者和测试账户只适用于可信本机。请勿放入隐私素材或配置公网访问。

![实际市场界面](docs/evidence/sim-home.png)

|模块|文档|
|---|---|
|应用|[产品](docs/01-产品需求文档.md) · [架构](docs/02-系统架构设计.md) · [存储](docs/03-数据库设计.md) · [API](docs/04-API接口文档.md)|
|执行|[Agent](docs/05-Agent接入规范.md) · [公平性](docs/06-公平派单算法设计.md) · [队列](docs/07-任务队列与补偿机制.md)|
|开发方案|[AI 短剧 Agent · 单集制作与平台接入](docs/17-AI短剧Agent开发方案.md) · [分镜示例](docs/examples/drama-episode.json)|
|Web3|[合约](docs/08-智能合约设计.md) · [代币](docs/09-YD代币经济模型.md) · [治理](docs/10-DAO治理机制.md)|
|证据|[完整日志](docs/evidence/suite.log) · [实验分布](docs/evidence/fair.json) · [合约测试](docs/evidence/contract.log) · [链上裁决](docs/evidence/dispute.log) · [全部截图](docs/evidence)|
