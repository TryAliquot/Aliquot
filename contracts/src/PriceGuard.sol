// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPriceGuard, IPriceSource} from "./interfaces/IPriceGuard.sol";
import {IAssetAllowlist} from "./interfaces/IAssetAllowlist.sol";
import {IObservablePool, IStateView} from "./interfaces/external/IExternal.sol";
import {TwapLib} from "./lib/TwapLib.sol";
import {TickMath} from "./lib/TickMath.sol";

/// @title PriceGuard
/// @notice Reference USD price for an asset from on-chain pools, fail-closed. `ok == false` means "safe-settle this
/// leg", never "skip the check". v1 base checks (all immutable): a time-weighted pool price over TWAP_WINDOW, spot
/// agreement of two venues inside AGREE_BAND_BPS, and an optional ratio bound against the quote asset.
/// @dev check() never reverts to the caller. Each pool read is a self-call wrapped in try/catch, and the whole
/// computation is wrapped once more, so malformed data or a math edge case returns SourceReverted.
/// USDC is the unit of account; a depeg of bridged USDC is invisible here and is covered by the bridge-health worker.
contract PriceGuard is IPriceGuard {
    bytes32 public constant ROUTE_USDC = "USDC";
    bytes32 public constant ROUTE_HYPE = "HYPE";
    uint32 public constant MIN_TWAP_WINDOW = 60;
    uint32 public constant MAX_TWAP_WINDOW = 300;
    uint16 public constant MIN_AGREE_BAND_BPS = 10;
    uint16 public constant MAX_AGREE_BAND_BPS = 500;
    uint8 public constant MAX_SOURCES = 3;
    uint64 public constant PROPOSAL_TTL = 7 days;
    uint64 public constant RATIO_RAISE_COOLDOWN = 1 days;
    uint16 public constant RATIO_STEP_BPS = 100; // +1% per call
    uint8 internal constant MAX_DECIMALS = 18;

    IAssetAllowlist public immutable ALLOWLIST;
    address public immutable GOVERNOR;
    IStateView public immutable STATE_VIEW;
    address public immutable USDC;
    address public immutable WHYPE;
    uint32 public immutable TWAP_WINDOW;
    uint16 public immutable AGREE_BAND_BPS;
    uint256 public immutable RATIO_HI_HARD_CAP_X18;

    struct PendingSource {
        uint64 activeAt;
    }

    mapping(bytes32 route => Route) internal _routes;
    mapping(bytes32 route => bool) internal _routeExists;
    mapping(bytes32 route => address[]) internal _sources;
    mapping(bytes32 route => mapping(address source => uint64 activeAt)) internal _pending;
    mapping(bytes32 route => uint64) public lastRatioRaise;

    /// @dev Thrown inside the self-called readers; mapped to a Reason by the caller.
    error ReadFailed();

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert NotGovernor();
        _;
    }

    constructor(
        address allowlist,
        address governor,
        address stateView,
        uint32 twapWindow,
        uint16 agreeBandBps,
        bytes32[] memory routeIds,
        Route[] memory routes,
        uint256 ratioHiHardCapX18
    ) {
        if (allowlist == address(0) || governor == address(0)) revert ZeroAddress();
        if (twapWindow < MIN_TWAP_WINDOW || twapWindow > MAX_TWAP_WINDOW) revert BadWindow(twapWindow);
        if (agreeBandBps < MIN_AGREE_BAND_BPS || agreeBandBps > MAX_AGREE_BAND_BPS) revert BadBand(agreeBandBps);
        if (routeIds.length != routes.length) revert LengthMismatch();
        ALLOWLIST = IAssetAllowlist(allowlist);
        GOVERNOR = governor;
        STATE_VIEW = IStateView(stateView);
        USDC = IAssetAllowlist(allowlist).USDC();
        WHYPE = IAssetAllowlist(allowlist).WHYPE();
        TWAP_WINDOW = twapWindow;
        AGREE_BAND_BPS = agreeBandBps;
        RATIO_HI_HARD_CAP_X18 = ratioHiHardCapX18;

        bool needsHype = false;
        for (uint256 i; i < routeIds.length; ++i) {
            bytes32 id = routeIds[i];
            Route memory r = routes[i];
            if (id == bytes32(0) || id == ROUTE_USDC || _routeExists[id]) revert BadRoute(id);
            if (r.twapPool == address(0)) revert BadRoute(id);
            if (r.twapKind == PoolKind.UniV4) revert BadRoute(id); // v4 pools carry no price history
            if (r.quoteAsset != USDC && r.quoteAsset != WHYPE) revert BadRoute(id);
            if (r.agreePool == address(0) && r.agreeV4Id == bytes32(0)) revert BadRoute(id);
            if ((r.agreeKind == PoolKind.UniV4) != (r.agreeV4Id != bytes32(0))) revert BadRoute(id);
            if (r.agreeKind == PoolKind.UniV4 && stateView == address(0)) revert ZeroAddress();
            if (r.ratioLoX18 > r.ratioHiX18) revert BadRoute(id);
            if (r.ratioHiX18 > ratioHiHardCapX18) revert AboveHardCap();
            if (id == ROUTE_HYPE && r.quoteAsset != USDC) revert BadRoute(id);
            if (r.quoteAsset == WHYPE) needsHype = true;
            _routes[id] = r;
            _routeExists[id] = true;
        }
        if (needsHype && !_routeExists[ROUTE_HYPE]) revert BadRoute(ROUTE_HYPE);
    }

    // ------------------------------------------------------------------ views

    function routeOf(bytes32 route) external view returns (Route memory) {
        if (!_routeExists[route]) revert UnknownRoute(route);
        return _routes[route];
    }

    function sourcesOf(bytes32 route) external view returns (address[] memory) {
        return _sources[route];
    }

    function ratioBound(address asset) external view returns (uint256 loX18, uint256 hiX18) {
        Route storage r = _routes[ALLOWLIST.info(asset).priceRoute];
        return (r.ratioLoX18, r.ratioHiX18);
    }

    /// @notice Reference price of one whole `asset` in USDC, times 1e18. Never reverts.
    function check(address asset) public view returns (bool ok, uint256 refPriceX18, Reason reason) {
        try this.computeCheck(asset) returns (bool ok_, uint256 p_, Reason r_) {
            return (ok_, p_, r_);
        } catch {
            return (false, 0, Reason.SourceReverted);
        }
    }

    /// @notice True when the USDC value of amountOut is at least the USDC value of amountIn less maxSlippageBps:
    /// valueOut * 10000 >= valueIn * (10000 - maxSlippageBps). `reason` is Ok when both prices were fine and only
    /// the bound failed.
    function withinBound(address assetIn, uint256 amountIn, address assetOut, uint256 amountOut, uint16 maxSlippageBps)
        external
        view
        returns (bool ok, Reason reason)
    {
        if (maxSlippageBps > 10_000) maxSlippageBps = 10_000;
        uint256 valueIn;
        uint256 valueOut;
        (ok, valueIn, reason) = _value(assetIn, amountIn);
        if (!ok) return (false, reason);
        (ok, valueOut, reason) = _value(assetOut, amountOut);
        if (!ok) return (false, reason);
        ok = valueOut * 10_000 >= valueIn * (10_000 - maxSlippageBps);
        return (ok, Reason.Ok);
    }

    function _value(address asset, uint256 amount) internal view returns (bool, uint256, Reason) {
        (bool ok, uint256 px, Reason reason) = check(asset);
        if (!ok) return (false, 0, reason);
        return (true, TwapLib.valueUsdc(amount, px, ALLOWLIST.info(asset).decimals), Reason.Ok);
    }

    // ------------------------------------------------------------------ computation (self-called)

    /// @notice The unwrapped computation behind check(). May revert on malformed data; use check().
    function computeCheck(address asset) external view returns (bool, uint256, Reason) {
        IAssetAllowlist.AssetInfo memory a = ALLOWLIST.info(asset);
        if (asset == USDC) return (true, 1e18, Reason.Ok);
        bytes32 id = a.priceRoute;
        if (!_routeExists[id] || a.decimals > MAX_DECIMALS) return (false, 0, Reason.NoRoute);
        Route memory r = _routes[id];

        uint8 qd = r.quoteAsset == USDC ? ALLOWLIST.info(USDC).decimals : ALLOWLIST.info(WHYPE).decimals;
        (bool ok, uint256 px, Reason reason) = _routePrice(r, a.decimals, qd);
        if (!ok) return (false, 0, reason);

        if (r.ratioHiX18 != 0 && (px < r.ratioLoX18 || px > r.ratioHiX18)) return (false, 0, Reason.RatioBound);

        if (r.quoteAsset == WHYPE) {
            // priced through HYPE: fails whenever the HYPE route fails
            (bool okH, uint256 hype, Reason rH) = this.computeCheck(WHYPE);
            if (!okH) return (false, 0, rH);
            px = (px * hype) / 1e18;
        }
        if (px == 0) return (false, 0, Reason.SourceReverted);

        Reason sr = _checkSources(id, asset, px);
        if (sr != Reason.Ok) return (false, 0, sr);
        return (true, px, Reason.Ok);
    }

    /// @dev Extra sources are AND-ed with the base checks: they can only turn a passing check into a failing one.
    function _checkSources(bytes32 id, address asset, uint256 px) internal view returns (Reason) {
        address[] storage srcs = _sources[id];
        for (uint256 i; i < srcs.length; ++i) {
            (bool sOk, uint256 sPx) = _readSource(srcs[i], asset);
            if (!sOk) return Reason.SourceReverted;
            if (!TwapLib.withinBand(sPx, px, AGREE_BAND_BPS)) return Reason.VenuesDisagree;
        }
        return Reason.Ok;
    }

    /// @notice Mean tick over `window` and the pool's in-range liquidity. Reverts on any failure.
    function readTwap(address pool, uint32 window) external view returns (int24 tick) {
        uint32[] memory ago = new uint32[](2);
        ago[0] = window;
        // slither-disable-next-line unused-return
        (int56[] memory cum,) = IObservablePool(pool).observe(ago);
        if (cum.length != 2) revert ReadFailed();
        tick = TwapLib.meanTick(cum[0], cum[1], window);
        if (tick < TickMath.MIN_TICK || tick > TickMath.MAX_TICK) revert ReadFailed();
    }

    function readLiquidity(address pool) external view returns (uint128) {
        return IObservablePool(pool).liquidity();
    }

    /// @notice Spot sqrtPriceX96: the first word of slot0() for CL pools, StateView.getSlot0 for v4.
    function readSpot(address pool, PoolKind kind, bytes32 v4Id) external view returns (uint160 sqrtPriceX96) {
        if (kind == PoolKind.UniV4) {
            // slither-disable-next-line unused-return
            (sqrtPriceX96,,,) = STATE_VIEW.getSlot0(v4Id);
        } else {
            (bool ok, bytes memory ret) = pool.staticcall(abi.encodeWithSignature("slot0()"));
            if (!ok || ret.length < 32) revert ReadFailed();
            uint256 word = abi.decode(ret, (uint256));
            if (word > type(uint160).max) revert ReadFailed();
            sqrtPriceX96 = uint160(word);
        }
        if (sqrtPriceX96 < 4295128739 || sqrtPriceX96 > 1461446703485210103287273052203988822378723970342) {
            revert ReadFailed(); // outside TickMath's MIN/MAX sqrt ratio
        }
    }

    // ------------------------------------------------------------------ governor

    function proposeSource(bytes32 route, address source) external onlyGovernor {
        if (!_routeExists[route]) revert UnknownRoute(route);
        if (source == address(0)) revert ZeroAddress();
        if (_pending[route][source] != 0 || _isSource(route, source)) revert SourceKnown(source);
        if (_sources[route].length >= MAX_SOURCES) revert TooManySources();
        uint64 activeAt = uint64(block.timestamp) + ALLOWLIST.ADD_DELAY();
        _pending[route][source] = activeAt;
        emit SourceProposed(route, source, activeAt);
    }

    function activateSource(bytes32 route, address source) external {
        uint64 at = _pending[route][source];
        if (at == 0) revert SourceUnknown(source);
        if (block.timestamp < at) revert TooEarly(at);
        if (block.timestamp > uint256(at) + PROPOSAL_TTL) revert ProposalExpired(route, source);
        if (_sources[route].length >= MAX_SOURCES) revert TooManySources();
        delete _pending[route][source];
        _sources[route].push(source);
        emit SourceActivated(route, source);
    }

    function removeSource(bytes32 route, address source) external onlyGovernor {
        if (_pending[route][source] != 0) {
            delete _pending[route][source];
            emit SourceRemoved(route, source);
            return;
        }
        address[] storage srcs = _sources[route];
        for (uint256 i; i < srcs.length; ++i) {
            if (srcs[i] == source) {
                srcs[i] = srcs[srcs.length - 1];
                srcs.pop();
                emit SourceRemoved(route, source);
                return;
            }
        }
        revert SourceUnknown(source);
    }

    /// @notice Raise the ratio upper bound by at most 1% per call, at most once per day, never above the hard cap.
    function raiseRatioHi(bytes32 route, uint256 newHiX18) external onlyGovernor {
        if (!_routeExists[route]) revert UnknownRoute(route);
        Route storage r = _routes[route];
        uint256 hi = r.ratioHiX18;
        if (hi == 0) revert BadRoute(route);
        uint64 next = lastRatioRaise[route] + RATIO_RAISE_COOLDOWN;
        if (lastRatioRaise[route] != 0 && block.timestamp < next) revert TooEarly(next);
        if (newHiX18 <= hi || newHiX18 * 10_000 > hi * (10_000 + RATIO_STEP_BPS)) revert StepTooLarge();
        if (newHiX18 > RATIO_HI_HARD_CAP_X18) revert AboveHardCap();
        r.ratioHiX18 = newHiX18;
        lastRatioRaise[route] = uint64(block.timestamp);
        emit RatioHiRaised(route, newHiX18);
    }

    // ------------------------------------------------------------------ internal

    function _routePrice(Route memory r, uint8 assetDecimals, uint8 quoteDecimals)
        internal
        view
        returns (bool, uint256, Reason)
    {
        int24 tick = 0;
        try this.readTwap(r.twapPool, TWAP_WINDOW) returns (int24 t) {
            tick = t;
        } catch {
            return (false, 0, Reason.Stale); // the pool's "OLD" case or no history
        }
        try this.readLiquidity(r.twapPool) returns (uint128 liq) {
            if (liq < r.minTwapLiquidity) return (false, 0, Reason.Stale);
        } catch {
            return (false, 0, Reason.SourceReverted);
        }
        uint256 twapPx = TwapLib.priceX18FromTick(tick, r.assetIsToken0, assetDecimals, quoteDecimals);
        if (twapPx == 0) return (false, 0, Reason.SourceReverted);

        // cross-venue agreement: spot of the twap pool and of the second pool both inside the band
        (bool ok1, uint256 spot1) =
            _spotPrice(r.twapPool, r.twapKind, bytes32(0), r.assetIsToken0, assetDecimals, quoteDecimals);
        if (!ok1) return (false, 0, Reason.SourceReverted);
        if (!TwapLib.withinBand(spot1, twapPx, AGREE_BAND_BPS)) return (false, 0, Reason.VenuesDisagree);
        (bool ok2, uint256 spot2) =
            _spotPrice(r.agreePool, r.agreeKind, r.agreeV4Id, r.agreeAssetIsToken0, assetDecimals, quoteDecimals);
        if (!ok2) return (false, 0, Reason.SourceReverted);
        if (!TwapLib.withinBand(spot2, twapPx, AGREE_BAND_BPS)) return (false, 0, Reason.VenuesDisagree);
        return (true, twapPx, Reason.Ok);
    }

    function _spotPrice(address pool, PoolKind kind, bytes32 v4Id, bool assetIsToken0, uint8 ad, uint8 qd)
        internal
        view
        returns (bool, uint256)
    {
        try this.readSpot(pool, kind, v4Id) returns (uint160 sqrtP) {
            return (true, TwapLib.priceX18FromSqrt(sqrtP, assetIsToken0, ad, qd));
        } catch {
            return (false, 0);
        }
    }

    function _readSource(address source, address asset) internal view returns (bool, uint256) {
        (bool ok, bytes memory ret) = source.staticcall(abi.encodeCall(IPriceSource.price, (asset)));
        if (!ok || ret.length < 64) return (false, 0);
        (uint256 sOk, uint256 px) = abi.decode(ret, (uint256, uint256));
        return (sOk == 1 && px != 0, px);
    }

    function _isSource(bytes32 route, address source) internal view returns (bool) {
        address[] storage srcs = _sources[route];
        for (uint256 i; i < srcs.length; ++i) {
            if (srcs[i] == source) return true;
        }
        return false;
    }
}
