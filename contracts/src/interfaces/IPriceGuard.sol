// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IPriceGuard
/// @notice Fail-closed reference price from on-chain pools. No third-party feed.
interface IPriceGuard {
    enum Reason {
        Ok,
        SourceReverted,
        Stale,
        VenuesDisagree,
        RatioBound,
        NoRoute
    }

    enum PoolKind {
        ClSlot0Six, // Aero CL style: slot0 returns six words
        ClSlot0Seven, // Ramses v3 / Uniswap v3 style: slot0 returns seven words
        UniV4 // Uniswap v4 via StateView.getSlot0(poolId)
    }

    struct Route {
        address twapPool; // pool with observe(); the reference
        PoolKind twapKind;
        bool assetIsToken0; // in twapPool
        address quoteAsset; // USDC, or WHYPE for assets priced through HYPE
        address agreePool; // second pool for the spot agreement check (zero with agreeV4Id set for a v4 pool)
        PoolKind agreeKind;
        bytes32 agreeV4Id; // Uniswap v4 pool id, read through StateView.getSlot0
        bool agreeAssetIsToken0;
        uint128 minTwapLiquidity; // twapPool.liquidity() below this returns Stale
        uint256 ratioLoX18; // 0 = no ratio bound; else the allowed price range against quoteAsset
        uint256 ratioHiX18;
    }

    function check(address asset) external view returns (bool ok, uint256 refPriceX18, Reason reason);
    function withinBound(address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, uint16 maxSlippageBps)
        external
        view
        returns (bool ok, Reason reason);

    function proposeSource(bytes32 route, address source) external;
    function activateSource(bytes32 route, address source) external;
    function removeSource(bytes32 route, address source) external;
    function raiseRatioHi(bytes32 route, uint256 newHiX18) external;

    function TWAP_WINDOW() external view returns (uint32);
    function AGREE_BAND_BPS() external view returns (uint16);
    function routeOf(bytes32 route) external view returns (Route memory);
    function ratioBound(address asset) external view returns (uint256 loX18, uint256 hiX18);
    function sourcesOf(bytes32 route) external view returns (address[] memory);

    event SourceProposed(bytes32 indexed route, address source, uint64 activeAt);
    event SourceActivated(bytes32 indexed route, address source);
    event SourceRemoved(bytes32 indexed route, address source);
    event RatioHiRaised(bytes32 indexed route, uint256 hiX18);

    error NotGovernor();
    error UnknownRoute(bytes32 route);
    error StepTooLarge();
    error AboveHardCap();
    error TooEarly(uint64 activeAt);
    /// @dev Additions to the brief.
    error ZeroAddress();
    error BadWindow(uint32 window);
    error BadBand(uint16 bps);
    error BadRoute(bytes32 route);
    error TooManySources();
    error SourceKnown(address source);
    error SourceUnknown(address source);
    error ProposalExpired(bytes32 route, address source);
    error BadDelay(uint64 delay);
    error LengthMismatch();
}

/// @notice An extra source returns its own view of the price; the guard requires it inside AGREE_BAND_BPS.
interface IPriceSource {
    function price(address asset) external view returns (bool ok, uint256 priceX18);
}
