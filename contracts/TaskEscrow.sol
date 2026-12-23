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
    mapping(address => uint256) public count;
    mapping(address => mapping(uint256 => Task)) public tasks;

    event Posted(address indexed owner, uint256 indexed id, address indexed author,
                 IERC20 token, uint256 amount, uint64 deadline, string title);
    event Settled(address indexed owner, uint256 indexed id, address indexed recipient,
                  IERC20 token, uint256 amount, State state);

    constructor(IERC20 yd_, IERC20 usd_) {
        require(yd_ != usd_ && address(yd_).code.length > 0 && address(usd_).code.length > 0);
        yd = yd_;
        usd = usd_;
    }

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

    function accept(uint256 id) external nonReentrant {
        Task storage task = tasks[msg.sender][id];
        require(task.state == State.Locked && block.timestamp < task.deadline, "not payable");
        settle(msg.sender, id, task, task.author, State.Paid);
    }

    function refund(address owner, uint256 id) external nonReentrant {
        Task storage task = tasks[owner][id];
        require(task.state == State.Locked && block.timestamp >= task.deadline, "not refundable");
        settle(owner, id, task, owner, State.Refunded);
    }

    function settle(address owner, uint256 id, Task storage task, address to, State state) private {
        task.state = state;
        task.token.safeTransfer(to, task.amount);
        emit Settled(owner, id, to, task.token, task.amount, state);
    }
}
