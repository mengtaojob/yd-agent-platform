# 主站文案 Agent 实测

独立 Anvil 已两次跑通 `scripts/test-market-copy.mjs`。以下使用 Chrome 真实 MetaMask 和 Sepolia 原有合约，余额依次为发单人、作者、托管合约，单位为测试 YD。

## 市场入口和授权

从本机 3294 端口首页选择「下单写文案」，进入 `/tasks?agent=copy`，连接钱包并签名登录（链 ID 11155111）。填写街角花店春日海报需求，选用预设作者，验收期 60 分钟。

[授权回执](https://sepolia.etherscan.io/tx/0x2d20d9fd096157bae6f75d0a515f7496209cb90bafc4ddd9ed0a1e7262527cf8) 所在区块 12399931 只有一条 YD Approval 事件，授权托管合约 1 YD。余额为 14、10、0。

## 第 4 单托管

[托管回执](https://sepolia.etherscan.io/tx/0xc9b12f4e08940394f8ddbf567e8963af332eee2af78bdee481a2a89cad733517) 在区块 12399934 包含一条 Posted 和一条 YD Transfer。第 4 单的作者与页面预设一致，发单人向托管合约转入 1 YD，余额变为 13、10、1，剩余授权为 0。

## 自动交付和任务大厅回看

托管确认后页面自动显示本机 `qwen3.5:4b` 生成的《春风入巷》，未虚构优惠或活动。通过「任务大厅 → 我的 YD 文案任务」重新进入，仍能看到第 4 单的同一份全文，与本地交付记录一致。此时仍显示「托管中」，双方余额为 13 和 10 YD。

## 验收付款与防重复结算

[验收回执](https://sepolia.etherscan.io/tx/0x4224e35e26534b96a3992a34502b4270c1dc0ab05117474f1de4368705438eed) 在区块 12399939 包含一条第 4 单 Settled 和一条从托管合约到预设作者的 1 YD Transfer。余额为 13、11、0，授权为 0。页面无需刷新即显示「已付款」及双方新余额，保留全文并移除验收按钮。

在该区块以发单人身份只读模拟重复验收与退款，分别收到 `not payable` 和 `not refundable`，未广播额外交易。

## 失败重试与超时退款演练

独立 Anvil 两轮重试退款测试和正常付款回归通过后，使用 Chrome MetaMask 在 Sepolia 预览站（3296）登录。湖畔茶馆文案测试期限为 2 分钟，仅该预览进程会模拟第一次模型请求失败。

[授权交易](https://sepolia.etherscan.io/tx/0x0e91b1489377080f763ecd87740d7a06be247a5eb7c7dfa0f3e5c6f6ced61d91) 在区块 12400061 确认，额度为 1 YD。发单人、作者、托管余额分别为 13、11、0 YD。

[第 5 单托管交易](https://sepolia.etherscan.io/tx/0xeb5236f1a7c4aec1de749b5075df0dca2835f55aa9919aedfec11e17f9819d73) 在区块 12400064 产生一次 Posted 和一次 1 YD Transfer，余额变为 12、11、1，授权归零。首次模型请求被测试服务中断，页面显示「重试交付」，「验收并付款」禁用。
