// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

contract DemoToken is ERC20 {
    uint8 immutable precision;
    constructor(string memory symbol_,uint8 d,uint256 supply) ERC20(symbol_,symbol_){
        precision=d;
        _mint(msg.sender,supply);
    }
    function decimals() public view override returns(uint8){return precision;}
}

contract MockYieldVault {
    using SafeERC20 for IERC20;
    IERC20 immutable asset;
    address immutable escrow;
    mapping(bytes32=>uint256) public shares;
    mapping(bytes32=>uint256) public gains;
    event Deposit(bytes32 indexed id,uint256 principal);
    event Redeem(bytes32 indexed id,uint256 principal,uint256 gain);
    constructor(IERC20 token){ asset=token; escrow=msg.sender; }
    modifier onlyEscrow(){require(msg.sender==escrow);_;}
    function deposit(bytes32 id,uint256 amount) external onlyEscrow {
        require(shares[id]==0);
        asset.safeTransferFrom(escrow,address(this),amount);
        shares[id]=amount;
        emit Deposit(id,amount);
    }
    function inject(bytes32 id) external onlyEscrow {
        require(shares[id]>0 && gains[id]==0);
        asset.safeTransferFrom(escrow,address(this),1e6);
        gains[id]=1e6;
    }
    function redeem(bytes32 id) external onlyEscrow returns(uint256 gain){
        uint256 amount=shares[id];gain=gains[id];require(amount>0);
        delete shares[id];delete gains[id];
        asset.safeTransfer(escrow,amount+gain);
        emit Redeem(id,amount,gain);
    }
}

contract Nexus is ReentrancyGuard,Pausable {
    using SafeERC20 for IERC20;
    IERC20 public immutable usd;
    IERC20 public immutable yd;
    MockYieldVault public immutable vault;
    address public immutable scheduler;
    uint256 public rewards=100000;
    uint256 public dao=500;
    uint256 public yieldReserve;
    enum Phase {Empty,Locked,Frozen,Pay,Return,Revise,Closed}
    struct Job {address owner;uint256 amount;Phase phase;bool deposit;address author;uint32 round;uint64 until;}
    mapping(bytes32=>Job) public jobs;
    mapping(bytes32=>mapping(address=>bool)) public allowed;
    mapping(bytes32=>mapping(address=>bool)) public juror;
    mapping(bytes32=>bool) public fullJury;
    mapping(bytes32=>mapping(address=>uint32)) public voted;
    mapping(bytes32=>mapping(uint32=>mapping(uint8=>uint8))) public counts;
    mapping(bytes32=>bool) public done;
    mapping(bytes32=>bool) public claimed;
    mapping(bytes32=>uint256) public feeBudget;
    event Applied(bytes32 indexed key,bytes32 indexed id,uint8 kind,address indexed account,uint256 amount,uint256 extra);
    event Vote(bytes32 indexed id,address indexed voter,uint32 round,uint8 choice);
    event Certified(bytes32 indexed id,address indexed author);
    modifier admin(){require(msg.sender==scheduler,"scheduler");_;}
    modifier once(bytes32 key){require(!done[key],"duplicate");done[key]=true;_;}
    constructor(IERC20 usdc,IERC20 token,uint256 reserve){
        usd=usdc;yd=token;scheduler=msg.sender;yieldReserve=reserve;
        vault=new MockYieldVault(usdc);usdc.forceApprove(address(vault),type(uint256).max);
    }
    function pause(bool value) external admin {if(value)_pause();else _unpause();}
    function lock(bytes32 key,bytes32 id,uint256 amount,bool strategy) external nonReentrant whenNotPaused once(key) {
        require(amount>0&&jobs[id].phase==Phase.Empty);
        jobs[id]=Job(msg.sender,amount,Phase.Locked,strategy,address(0),0,0);
        usd.safeTransferFrom(msg.sender,address(this),amount);
        if(strategy)vault.deposit(id,amount);
        emit Applied(key,id,1,msg.sender,amount,strategy?1:0);
    }
    function inject(bytes32 key,bytes32 id) external admin whenNotPaused once(key) {
        require(jobs[id].phase==Phase.Locked);yieldReserve-=1e6;vault.inject(id);
        emit Applied(key,id,2,msg.sender,1e6,0);
    }
    // 调度者证明有效交付集合，不能代表客户任选作者提款。
    function certify(bytes32 key,bytes32 id,address[] calldata authors) external admin once(key) {
        Job storage j=jobs[id];require(j.phase==Phase.Locked&&authors.length<=3);
        for(uint i=0;i<authors.length;i++){
            require(authors[i]!=address(0)&&authors[i]!=j.owner);
            allowed[id][authors[i]]=true;emit Certified(id,authors[i]);
        }
        emit Applied(key,id,3,msg.sender,0,0);
    }
    function open(bytes32 key,bytes32 id,address author,address[] calldata jury) external nonReentrant whenNotPaused once(key){
        Job storage j=jobs[id];require(j.phase==Phase.Locked&&msg.sender==j.owner&&allowed[id][author]&&jury.length<=5);
        j.phase=Phase.Frozen;j.author=author;j.round=1;j.until=uint64(block.timestamp+48 hours);
        for(uint i=0;i<jury.length;i++){
            address w=jury[i];require(!allowed[id][w]&&w!=j.owner&&!juror[id][w]&&yd.balanceOf(w)>=50);
            juror[id][w]=true;
        }
        fullJury[id] = jury.length == 5;
        if (!fullJury[id]) j.until = uint64(block.timestamp);
        yd.safeTransferFrom(msg.sender,address(this),5);dao+=5;feeBudget[id]=5;
        emit Applied(key,id,4,j.owner,5,j.amount);
    }
    function vote(bytes32 key,bytes32 id,uint8 choice) external whenNotPaused once(key) {
        Job storage j=jobs[id];require(j.phase==Phase.Frozen&&fullJury[id]&&block.timestamp<j.until);
        require(choice < (j.round == 1 ? 3 : 2));
        require(juror[id][msg.sender]&&voted[id][msg.sender]<j.round);
        voted[id][msg.sender]=j.round;
        if (++counts[id][j.round][choice] == 3) {
            j.phase = choice == 0 ? Phase.Return : choice == 1 ? Phase.Pay : Phase.Revise;
            if (j.phase == Phase.Revise) j.until = uint64(block.timestamp + 24 hours);
        }
        emit Vote(id,msg.sender,j.round,choice);emit Applied(key,id,5,msg.sender,choice,j.round);
    }
    function recheck(bytes32 key,bytes32 id,bool pass) external once(key){
        Job storage j=jobs[id];
        require(msg.sender == j.owner && j.phase == Phase.Revise && block.timestamp < j.until);
        if (pass) j.phase = Phase.Pay;
        else startFinalReview(j);
        emit Applied(key,id,6,msg.sender,pass?1:0,j.round);
    }
    function startFinalReview(Job storage j) private {
        j.round = 2;
        j.phase = Phase.Frozen;
        j.until = uint64(block.timestamp + 48 hours);
    }
    function reviewTimeout(bytes32 key, bytes32 id) external admin whenNotPaused once(key) {
        Job storage j = jobs[id];
        require((j.phase == Phase.Frozen || j.phase == Phase.Revise) && block.timestamp >= j.until);
        if (j.round == 1) startFinalReview(j);
        else j.phase = Phase.Return;
        emit Applied(key, id, 13, j.owner, j.phase == Phase.Return ? 1 : 0, j.round);
    }
    function settle(bytes32 key,bytes32 id,address to,bool refund) external nonReentrant whenNotPaused once(key){
        Job storage j=jobs[id];require(j.owner==msg.sender);
        if(refund)require((j.phase==Phase.Return||j.phase==Phase.Locked)&&to==j.owner);
        else require((j.phase==Phase.Locked||(j.phase==Phase.Pay&&to==j.author))&&allowed[id][to]);
        j.phase=Phase.Closed;
        uint256 gain;
        if(j.deposit){
            uint256 before_=usd.balanceOf(address(this));gain=vault.redeem(id);
            require(usd.balanceOf(address(this))>=before_+j.amount+gain);
            if(gain>0)usd.safeTransfer(j.owner,gain);
        }
        usd.safeTransfer(to,j.amount);
        emit Applied(key,id,refund?8:7,to,j.amount,gain);
    }
    function hire(bytes32 key,bytes32 id,address to,uint256 n) external nonReentrant whenNotPaused once(key){
        require(n>0&&msg.sender!=to);usd.safeTransferFrom(msg.sender,to,n);emit Applied(key,id,9,to,n,0);
    }
    function promoteAgent(bytes32 key, bytes32 id) external nonReentrant whenNotPaused once(key) {
        yd.safeTransferFrom(msg.sender, address(this), 10);
        rewards += 10;
        emit Applied(key, id, 11, msg.sender, 10, 0);
    }
    function sendYD(bytes32 key, bytes32 id, address to, uint256 amount) external nonReentrant whenNotPaused once(key) {
        require(amount > 0 && to != msg.sender && to != address(this));
        yd.safeTransferFrom(msg.sender, to, amount);
        emit Applied(key, id, 12, to, amount, 0);
    }
    function reward(bytes32 key,bytes32 source,address to,uint256 n,bytes32 dispute) external admin nonReentrant whenNotPaused once(key){
        require(!claimed[source]);claimed[source]=true;
        if(dispute!=bytes32(0)){
            require(n==1&&jobs[dispute].phase==Phase.Closed&&voted[dispute][to]>0);
            feeBudget[dispute]--;dao--;
        }else{require(n==10||n==20);rewards-=n;}
        yd.safeTransfer(to,n);emit Applied(key,source,10,to,n,0);
    }
}
