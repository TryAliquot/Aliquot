// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IFeeVault, IStakeTiers} from "./interfaces/IFeeVault.sol";

/// @title FeeVault
/// @notice Receives conversion fees and routes them 8000/1000/500/500 to four sinks fixed once, forever.
/// @dev The fee starts at 0 and can never exceed MAX_FEE_BPS. A raise waits ADD_DELAY and lapses PENDING_TTL after
/// it becomes due; a lowering applies at once. The vault only receives tokens, so any router version can pay into it.
contract FeeVault is IFeeVault, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_FEE_BPS = 50;
    uint16 public constant SPLIT_WORK_BPS = 8000;
    uint16 public constant SPLIT_TREASURY_BPS = 1000;
    uint16 public constant SPLIT_BONDED_BPS = 500;
    uint16 public constant SPLIT_BURN_BPS = 500;
    uint16 public constant TIER1_SCALE_BPS = 6000;
    uint64 public constant MIN_ADD_DELAY = 1 days;
    uint64 public constant MAX_ADD_DELAY = 30 days;
    uint64 public constant PENDING_TTL = 7 days;
    uint256 internal constant STAKE_READ_GAS = 50_000;

    address public immutable GOVERNOR;
    uint64 public immutable ADD_DELAY;

    uint16 public feeBps;
    uint16 internal _pendingBps;
    uint64 internal _pendingAt;

    address internal _work;
    address internal _treasury;
    address internal _bonded;
    address internal _burn;
    address public stake;

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert NotGovernor();
        _;
    }

    constructor(address governor, uint64 addDelay) {
        if (governor == address(0)) revert ZeroAddress();
        if (addDelay < MIN_ADD_DELAY || addDelay > MAX_ADD_DELAY) revert BadDelay(addDelay);
        GOVERNOR = governor;
        ADD_DELAY = addDelay;
    }

    // ------------------------------------------------------------------ views

    function pendingFee() external view returns (uint16 bps, uint64 activeAt) {
        return (_pendingBps, _pendingAt);
    }

    function sinks() external view returns (address work, address treasury, address bonded, address burn) {
        return (_work, _treasury, _bonded, _burn);
    }

    /// @notice Tier 0 until the stake contract is set. A failing or misbehaving stake read counts as tier 0.
    function tierOf(address wallet) public view returns (uint8) {
        address s = stake;
        if (s == address(0)) return 0;
        // Low-level read: a revert, short return data or malformed data all count as tier 0, never as a revert.
        (bool ok, bytes memory ret) = s.staticcall{gas: STAKE_READ_GAS}(abi.encodeCall(IStakeTiers.tierOf, (wallet)));
        if (!ok || ret.length < 32) return 0;
        return abi.decode(ret, (uint256)) == 0 ? 0 : 1;
    }

    /// @notice The fee for a recipient: feeBps for tier 0, feeBps * 6000 / 10000 for tier 1. Never above feeBps.
    function feeBpsFor(address recipient) external view returns (uint16) {
        uint16 f = feeBps;
        if (f == 0) return 0;
        return tierOf(recipient) == 0 ? f : uint16((uint256(f) * TIER1_SCALE_BPS) / 10_000);
    }

    // ------------------------------------------------------------------ governor

    function setFeeBps(uint16 bps) external onlyGovernor {
        if (bps > MAX_FEE_BPS) revert FeeTooHigh(bps);
        if (_work == address(0)) revert SinksNotSet();
        if (bps <= feeBps) {
            feeBps = bps;
            _pendingBps = 0;
            _pendingAt = 0;
            emit FeeSet(bps);
        } else {
            uint64 activeAt = uint64(block.timestamp) + ADD_DELAY;
            _pendingBps = bps;
            _pendingAt = activeAt;
            emit FeePending(bps, activeAt);
        }
    }

    function setSinksOnce(address work, address treasury, address bonded, address burn) external onlyGovernor {
        if (_work != address(0)) revert AlreadySet();
        if (work == address(0) || treasury == address(0) || bonded == address(0) || burn == address(0)) {
            revert ZeroAddress();
        }
        _work = work;
        _treasury = treasury;
        _bonded = bonded;
        _burn = burn;
        emit SinksSet(work, treasury, bonded, burn);
    }

    function setStakeOnce(address stake_) external onlyGovernor {
        if (stake != address(0)) revert AlreadySet();
        if (stake_ == address(0)) revert ZeroAddress();
        stake = stake_;
        emit StakeSet(stake_);
    }

    // ------------------------------------------------------------------ anyone

    function applyFeeBps() external {
        uint64 at = _pendingAt;
        // slither-disable-next-line incorrect-equality
        if (at == 0) revert NothingPending();
        if (block.timestamp < at) revert TooEarly(at);
        if (block.timestamp > uint256(at) + PENDING_TTL) revert PendingExpired(at + PENDING_TTL);
        uint16 bps = _pendingBps;
        feeBps = bps;
        _pendingBps = 0;
        _pendingAt = 0;
        emit FeeSet(bps);
    }

    /// @notice Split this asset's whole balance 8000/1000/500/500. The remainder of rounding goes to work.
    function route(address asset) external nonReentrant {
        address work = _work;
        if (work == address(0)) revert SinksNotSet();
        uint256 bal = IERC20(asset).balanceOf(address(this));
        // slither-disable-next-line incorrect-equality
        if (bal == 0) revert NothingToRoute();
        uint256 treasury = (bal * SPLIT_TREASURY_BPS) / 10_000;
        uint256 bonded = (bal * SPLIT_BONDED_BPS) / 10_000;
        uint256 burn = (bal * SPLIT_BURN_BPS) / 10_000;
        uint256 toWork = bal - treasury - bonded - burn;
        IERC20(asset).safeTransfer(work, toWork);
        if (treasury != 0) IERC20(asset).safeTransfer(_treasury, treasury);
        if (bonded != 0) IERC20(asset).safeTransfer(_bonded, bonded);
        if (burn != 0) IERC20(asset).safeTransfer(_burn, burn);
        emit Routed(asset, toWork, treasury, bonded, burn);
    }
}
