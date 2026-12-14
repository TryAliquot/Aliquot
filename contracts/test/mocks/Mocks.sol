// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TickMath} from "../../src/lib/TickMath.sol";
import {IShadowRegistry} from "../../src/interfaces/external/IExternal.sol";

contract MockERC20 is ERC20 {
    uint8 internal immutable _dec;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _dec = d;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Keeps 1% of every transfer (fee-on-transfer token).
contract FeeOnTransferERC20 is MockERC20 {
    constructor() MockERC20("Fee", "FEE", 18) {}

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 cut = value / 100;
            super._update(from, address(0xdead), cut);
            value -= cut;
        }
        super._update(from, to, value);
    }
}

contract MockWHYPE is MockERC20 {
    constructor() MockERC20("Wrapped HYPE", "WHYPE", 18) {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external {
        _burn(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "send");
    }

    receive() external payable {
        _mint(msg.sender, msg.value);
    }
}

/// @notice A concentrated-liquidity pool stub: observe() returns a constant mean tick, slot0() a spot price.
contract MockPool {
    int24 public twapTick;
    uint160 public spotSqrtPrice;
    uint128 internal _liq = 1e24;
    bool public revertObserve;
    bool public revertSlot0;
    bool public revertLiquidity;
    bool public sevenWords;
    bool public shortObserve;

    constructor(int24 tick, bool seven) {
        twapTick = tick;
        spotSqrtPrice = TickMath.getSqrtRatioAtTick(tick);
        sevenWords = seven;
    }

    function setTwapTick(int24 t) external {
        twapTick = t;
    }

    function setSpotTick(int24 t) external {
        spotSqrtPrice = TickMath.getSqrtRatioAtTick(t);
    }

    function setSpotSqrt(uint160 s) external {
        spotSqrtPrice = s;
    }

    function setLiquidity(uint128 l) external {
        _liq = l;
    }

    function liquidity() external view returns (uint128) {
        require(!revertLiquidity, "liq");
        return _liq;
    }

    function setReverts(bool o, bool s, bool l) external {
        revertObserve = o;
        revertSlot0 = s;
        revertLiquidity = l;
    }

    function setShortObserve(bool v) external {
        shortObserve = v;
    }

    function observe(uint32[] calldata secondsAgos) external view returns (int56[] memory c, uint160[] memory l) {
        require(!revertObserve, "OLD");
        if (shortObserve) {
            c = new int56[](1);
            l = new uint160[](1);
            return (c, l);
        }
        c = new int56[](secondsAgos.length);
        l = new uint160[](secondsAgos.length);
        int56 base = 1_000_000_000;
        for (uint256 i; i < secondsAgos.length; ++i) {
            c[i] = base - int56(twapTick) * int56(uint56(secondsAgos[i]));
        }
    }

    function slot0() external view returns (bytes memory) {
        require(!revertSlot0, "slot0");
        // return raw words so both the six-word and seven-word layouts can be exercised
        uint256 w0 = spotSqrtPrice;
        if (sevenWords) {
            assembly {
                mstore(0x00, w0)
                mstore(0x20, 0)
                mstore(0x40, 0)
                mstore(0x60, 0)
                mstore(0x80, 0)
                mstore(0xa0, 0)
                mstore(0xc0, 1)
                return(0x00, 0xe0)
            }
        }
        assembly {
            mstore(0x00, w0)
            mstore(0x20, 0)
            mstore(0x40, 0)
            mstore(0x60, 0)
            mstore(0x80, 0)
            mstore(0xa0, 1)
            return(0x00, 0xc0)
        }
    }
}

contract MockStateView {
    mapping(bytes32 => uint160) public sqrt;
    bool public reverts;

    function set(bytes32 id, int24 tick) external {
        sqrt[id] = TickMath.getSqrtRatioAtTick(tick);
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function getSlot0(bytes32 id) external view returns (uint160, int24, uint24, uint24) {
        require(!reverts, "sv");
        return (sqrt[id], 0, 0, 0);
    }
}

contract MockPriceSource {
    bool public ok = true;
    uint256 public px;
    bool public reverts;

    function set(bool ok_, uint256 px_, bool reverts_) external {
        ok = ok_;
        px = px_;
        reverts = reverts_;
    }

    function price(address) external view returns (bool, uint256) {
        require(!reverts, "src");
        return (ok, px);
    }
}

/// @notice A venue stub. swap() pulls the exact approval (or uses a pre-funded balance for execute()) and pays the
/// configured output to msg.sender. Modes simulate failures.
contract MockVenue {
    enum Mode {
        Normal,
        Revert,
        BurnGas,
        ShortPay,
        OverPull,
        TakeOutput
    }

    Mode public mode;
    // out = in * num / den
    mapping(address => mapping(address => uint256)) public num;
    mapping(address => mapping(address => uint256)) public den;
    uint256 public shortBps;

    function setRate(address tin, address tout, uint256 n, uint256 d) external {
        num[tin][tout] = n;
        den[tin][tout] = d;
    }

    function setMode(Mode m) external {
        mode = m;
    }

    function setShortBps(uint256 b) external {
        shortBps = b;
    }

    function quote(address tin, address tout, uint256 amountIn) public view returns (uint256) {
        return (amountIn * num[tin][tout]) / den[tin][tout];
    }

    function swap(address tin, address tout, uint256 amountIn) external returns (uint256 out) {
        return _swap(tin, tout, amountIn, true);
    }

    /// @dev Universal Router-shaped entry: selector 0x3593564c execute(bytes,bytes[],uint256). The input was
    /// pre-funded; the decoded inputs carry (tin, tout, amountIn).
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256) external payable {
        commands;
        (address tin, address tout, uint256 amountIn) = abi.decode(inputs[0], (address, address, uint256));
        _swap(tin, tout, amountIn, false);
    }

    function _swap(address tin, address tout, uint256 amountIn, bool pull) internal returns (uint256 out) {
        if (mode == Mode.Revert) revert("venue");
        if (mode == Mode.BurnGas) {
            while (true) {}
        }
        if (pull) {
            uint256 take = mode == Mode.OverPull ? amountIn + 1 : amountIn;
            IERC20(tin).transferFrom(msg.sender, address(this), take);
        }
        out = quote(tin, tout, amountIn);
        if (mode == Mode.ShortPay) out = (out * (10_000 - shortBps)) / 10_000;
        MockERC20(tout).mint(msg.sender, out);
        if (mode == Mode.TakeOutput) {
            IERC20(tout).transferFrom(msg.sender, address(this), 1);
        }
    }
}

contract MockNativeRegistry {
    mapping(uint256 => address) public owners;
    mapping(uint256 => uint64) public expiries;

    function set(uint256 id, address owner, uint64 expiry) external {
        owners[id] = owner;
        expiries[id] = expiry;
    }

    error NameExpired();

    function ownerOf(uint256 id) external view returns (address) {
        if (expiries[id] <= block.timestamp) revert NameExpired();
        return owners[id];
    }
}

contract MockShadowRegistry {
    mapping(uint256 => IShadowRegistry.Shadow) internal _s;
    bool public reverts;

    function set(uint256 id, IShadowRegistry.Shadow calldata s) external {
        _s[id] = s;
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function getShadow(uint256 id) external view returns (IShadowRegistry.Shadow memory) {
        require(!reverts, "shadow");
        return _s[id];
    }
}

contract MockStake {
    mapping(address => uint8) public tierOf;
    bool public reverts;

    function set(address w, uint8 t) external {
        tierOf[w] = t;
    }
}

contract RevertingStake {
    function tierOf(address) external pure returns (uint8) {
        revert("no");
    }
}

/// @notice ERC-1271 wallet controlled by one EOA.
contract Mock1271Wallet {
    address public immutable signer;

    constructor(address s) {
        signer = s;
    }

    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        (uint8 v, bytes32 r, bytes32 s) = (uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
        return ecrecover(hash, v, r, s) == signer ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

contract RejectNative {
    receive() external payable {
        revert("no native");
    }
}

/// @notice Permit2 stand-in for unit tests: checks the witness binding and moves the tokens.
contract MockPermit2 {
    bytes32 public lastWitness;
    string public lastTypeString;

    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    function permitWitnessTransferFrom(
        PermitTransferFrom calldata permit,
        SignatureTransferDetails calldata details,
        address owner,
        bytes32 witness,
        string calldata witnessTypeString,
        bytes calldata signature
    ) external {
        require(block.timestamp <= permit.deadline, "expired");
        require(keccak256(signature) == keccak256(abi.encode(witness, owner, permit.nonce)), "sig");
        lastWitness = witness;
        lastTypeString = witnessTypeString;
        IERC20(permit.permitted.token).transferFrom(owner, details.to, details.requestedAmount);
    }
}
