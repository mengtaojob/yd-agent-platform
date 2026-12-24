# 主站文案 Agent 实测

独立 Anvil 已两次跑通 `scripts/test-market-copy.mjs`。以下使用 Chrome 真实 MetaMask 和 Sepolia 原有合约，余额依次为发单人、作者、托管合约，单位为测试 YD。

## 市场入口和授权

从本机 3294 端口首页选择「下单写文案」，进入 `/tasks?agent=copy`，连接钱包并签名登录（链 ID 11155111）。填写街角花店春日海报需求，选用预设作者，验收期 60 分钟。

[授权回执](https://sepolia.etherscan.io/tx/0x2d20d9fd096157bae6f75d0a515f7496209cb90bafc4ddd9ed0a1e7262527cf8) 所在区块 12399931 只有一条 YD Approval 事件，授权托管合约 1 YD。余额为 14、10、0。
