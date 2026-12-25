// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// 指定作者的直接委托。按发单人编号，本金不进入奖励池或收益金库。
contract TaskEscrow is ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable yd;
    IERC20 public immutable usd;

    enum State { Empty, Locked, Paid, Refunded }
    struct Task {
        address author;
        uint64 deadline;
        State state;
        IERC20 token;
        uint256 amount;
        string title;
    }
    // count 按发单人记录最新序号，tasks 以发单人地址和该序号联合定位。
    mapping(address => uint256) public count;
    mapping(address => mapping(uint256 => Task)) public tasks;

    event Posted(address indexed owner, uint256 indexed id, address indexed author,
                 IERC20 token, uint256 amount, uint64 deadline, string title);
    event Settled(address indexed owner, uint256 indexed id, address indexed recipient,
                  IERC20 token, uint256 amount, State state);

    /// yd_ 和 usd_ 分别为允许托管的两种 ERC-20 合约。
    constructor(IERC20 yd_, IERC20 usd_) {
        require(yd_ != usd_ && address(yd_).code.length > 0 && address(usd_).code.length > 0);
        yd = yd_;
        usd = usd_;
    }

    /// 发单并锁定本金，对应 TaskWallet 和 PlatformTasks 的 post 操作。
    /// id 为发单人下一序号，author 为交付方，token 为支付代币，amount 为最小单位金额。
    /// duration 为有效秒数，title 为链上标题（最多 180 字节）。
    function post(uint256 id, address author, IERC20 token, uint256 amount,
                  uint64 duration, string calldata title) external nonReentrant {
        require(id == count[msg.sender] + 1, "stale id");
        require(author != address(0) && author != msg.sender && author != address(this), "author");
        require((token == yd || token == usd) && amount > 0, "asset");
        require(duration >= 60 && duration <= 30 days, "duration");
        require(bytes(title).length > 0 && bytes(title).length <= 180, "title");
        uint64 deadline = uint64(block.timestamp) + duration;
        count[msg.sender] = id;
        tasks[msg.sender][id] = Task(author, deadline, State.Locked, token, amount, title);
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Posted(msg.sender, id, author, token, amount, deadline, title);
    }

    /// 发单人在截止前验收自己的订单 id，本金转给指定作者。
    function accept(uint256 id) external nonReentrant {
        Task storage task = tasks[msg.sender][id];
        require(task.state == State.Locked && block.timestamp < task.deadline, "not payable");
        settle(msg.sender, id, task, task.author, State.Paid);
    }

    /// 任何地址都可触发 owner 的逾期订单 id 退款，本金退回 owner。
    function refund(address owner, uint256 id) external nonReentrant {
        Task storage task = tasks[owner][id];
        require(task.state == State.Locked && block.timestamp >= task.deadline, "not refundable");
        settle(owner, id, task, owner, State.Refunded);
    }

    /// 更新任务 task 并转账给 to。owner 与 id 标识订单，state 为结算后的终态。
    function settle(address owner, uint256 id, Task storage task, address to, State state) private {
        task.state = state;
        task.token.safeTransfer(to, task.amount);
        emit Settled(owner, id, to, task.token, task.amount, state);
    }
}
