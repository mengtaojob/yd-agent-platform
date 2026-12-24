# 主站文案 Agent 实测

独立 Anvil 已两次跑通 `scripts/test-market-copy.mjs`。以下使用 Chrome 真实 MetaMask 和 Sepolia 原有合约，余额依次为发单人、作者、托管合约，单位为测试 YD。

## 市场入口和授权

从本机 3294 端口首页选择「下单写文案」，进入 `/tasks?agent=copy`，连接钱包并签名登录（链 ID 11155111）。填写街角花店春日海报需求，选用预设作者，验收期 60 分钟。

[授权回执](https://sepolia.etherscan.io/tx/0x2d20d9fd096157bae6f75d0a515f7496209cb90bafc4ddd9ed0a1e7262527cf8) 所在区块 12399931 只有一条 YD Approval 事件，授权托管合约 1 YD。余额为 14、10、0。

## 第 4 单托管

[托管回执](https://sepolia.etherscan.io/tx/0xc9b12f4e08940394f8ddbf567e8963af332eee2af78bdee481a2a89cad733517) 在区块 12399934 包含一条 Posted 和一条 YD Transfer。第 4 单的作者与页面预设一致，发单人向托管合约转入 1 YD，余额变为 13、10、1，剩余授权为 0。

## 自动交付和任务大厅回看

托管确认后页面自动显示本机 `qwen3.5:4b` 生成的《春风入巷》，未虚构优惠或活动。通过「任务大厅 → 我的 YD 文案任务」重新进入，仍能看到第 4 单的同一份全文，与本地交付记录一致。此时仍显示「托管中」，双方余额为 13 和 10 YD。
