// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IFeeVault
/// @notice Bounded fee, fixed four-way route. No slice is paid for holding $ALQT.
interface IFeeVault {
    function MAX_FEE_BPS() external pure returns (uint16); // 50
    function SPLIT_WORK_BPS() external pure returns (uint16); // 8000
    function SPLIT_TREASURY_BPS() external pure returns (uint16); // 1000
    function SPLIT_BONDED_BPS() external pure returns (uint16); // 500
    function SPLIT_BURN_BPS() external pure returns (uint16); // 500
    function GOVERNOR() external view returns (address);
    function ADD_DELAY() external view returns (uint64);

    function feeBps() external view returns (uint16);
    function feeBpsFor(address recipient) external view returns (uint16);
    function tierOf(address wallet) external view returns (uint8);
    function pendingFee() external view returns (uint16 bps, uint64 activeAt);
    function setFeeBps(uint16 bps) external;
    function applyFeeBps() external;
    function setSinksOnce(address work, address treasury, address bonded, address burn) external;
    function setStakeOnce(address stake) external;
    function sinks() external view returns (address work, address treasury, address bonded, address burn);
    function stake() external view returns (address);

    function route(address asset) external;

    event FeeSet(uint16 bps);
    event FeePending(uint16 bps, uint64 activeAt);
    event SinksSet(address work, address treasury, address bonded, address burn);
    event StakeSet(address stake);
    event Routed(address indexed asset, uint256 work, uint256 treasury, uint256 bonded, uint256 burn);

    error NotGovernor();
    error FeeTooHigh(uint16 bps);
    error SinksNotSet();
    error AlreadySet();
    error ZeroAddress();
    error NothingPending();
    error TooEarly(uint64 activeAt);
    error NothingToRoute();
    /// @dev Addition to the brief: a pending raise lapses PENDING_TTL after it becomes due.
    error PendingExpired(uint64 expiredAt);
    /// @dev Addition to the brief: ADD_DELAY must sit inside [MIN_ADD_DELAY, MAX_ADD_DELAY].
    error BadDelay(uint64 delay);
}

/// @notice The stake contract FeeVault reads tiers from (built in phase 3).
interface IStakeTiers {
    function tierOf(address wallet) external view returns (uint8);
}
