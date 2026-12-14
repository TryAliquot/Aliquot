// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "../Base.t.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {IPriceGuard} from "../../src/interfaces/IPriceGuard.sol";
import {MockPool, MockPriceSource, MockERC20} from "../mocks/Mocks.sol";

contract PriceGuardTest is BaseTest {
    function _assertReason(address asset, IPriceGuard.Reason want) internal view {
        (bool ok, uint256 px, IPriceGuard.Reason r) = guard.check(asset);
        assertFalse(ok, "should fail closed");
        assertEq(px, 0);
        assertEq(uint8(r), uint8(want), "reason");
    }

    function test_usdcIsOne() public view {
        (bool ok, uint256 px, IPriceGuard.Reason r) = guard.check(address(usdc));
        assertTrue(ok);
        assertEq(px, 1e18);
        assertEq(uint8(r), 0);
    }

    function test_hypePrice_about25() public view {
        uint256 px = _px(address(whype));
        assertApproxEqRel(px, 25e18, 0.001e18);
    }

    function test_kntqPricedThroughHype() public view {
        uint256 px = _px(address(kntq));
        assertApproxEqRel(px, 0.5e18, 0.002e18, "0.02 HYPE x $25");
    }

    function test_constants_andViews() public view {
        assertEq(guard.TWAP_WINDOW(), 120);
        assertEq(guard.AGREE_BAND_BPS(), 50);
        assertEq(guard.routeOf("HYPE").twapPool, address(hypeTwap));
        assertEq(guard.sourcesOf("HYPE").length, 0);
        (uint256 lo, uint256 hi) = guard.ratioBound(address(whype));
        assertEq(lo, 0);
        assertEq(hi, 0);
    }

    function test_routeOf_unknown() public {
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.UnknownRoute.selector, bytes32("NOPE")));
        guard.routeOf("NOPE");
    }

    function test_noRoute_forUnlistedAsset() public {
        MockERC20 x = new MockERC20("X", "X", 18);
        _assertReason(address(x), IPriceGuard.Reason.NoRoute);
    }

    function test_stale_whenObserveReverts() public {
        hypeTwap.setReverts(true, false, false);
        _assertReason(address(whype), IPriceGuard.Reason.Stale);
        _assertReason(address(kntq), IPriceGuard.Reason.Stale); // KNTQ fails whenever HYPE fails
    }

    function test_stale_whenObserveShort() public {
        hypeTwap.setShortObserve(true);
        _assertReason(address(whype), IPriceGuard.Reason.Stale);
    }

    function test_stale_whenLiquidityLow() public {
        hypeTwap.setLiquidity(1);
        _assertReason(address(whype), IPriceGuard.Reason.Stale);
    }

    function test_sourceReverted_whenLiquidityReverts() public {
        hypeTwap.setReverts(false, false, true);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
    }

    function test_sourceReverted_whenSlot0Reverts() public {
        hypeTwap.setReverts(false, true, false);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
        hypeTwap.setReverts(false, false, false);
        hypeAgree.setReverts(false, true, false);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
    }

    function test_sourceReverted_whenSpotOutOfRange() public {
        hypeAgree.setSpotSqrt(1);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
    }

    /// @dev Spot moved within one block on the TWAP pool: the 2-minute mean has not caught up, so the venues
    /// disagree and the guard fails closed instead of pricing at the manipulated spot.
    function test_venuesDisagree_onSpotManipulation() public {
        hypeTwap.setSpotTick(HYPE_TICK + 200); // about 2%
        _assertReason(address(whype), IPriceGuard.Reason.VenuesDisagree);
        hypeTwap.setSpotTick(HYPE_TICK);
        hypeAgree.setSpotTick(HYPE_TICK - 200);
        _assertReason(address(whype), IPriceGuard.Reason.VenuesDisagree);
    }

    function test_withinBand_smallMoveStillOk() public {
        hypeAgree.setSpotTick(HYPE_TICK + 30); // about 0.3%, inside 50 bps
        (bool ok,,) = guard.check(address(whype));
        assertTrue(ok);
    }

    // ------------------------------------------------------------------ withinBound

    function test_withinBound_fairAndShort() public view {
        uint256 px = _px(address(whype));
        uint256 usdcIn = 1_000e6;
        uint256 fairOut = (usdcIn * 1e12 * 1e18) / px;
        (bool ok, IPriceGuard.Reason r) = guard.withinBound(address(usdc), usdcIn, address(whype), fairOut, 50);
        assertTrue(ok);
        assertEq(uint8(r), 0);
        (ok, r) = guard.withinBound(address(usdc), usdcIn, address(whype), (fairOut * 9940) / 10_000, 50);
        assertFalse(ok, "0.6% short with a 0.5% bound");
        assertEq(uint8(r), 0, "Ok reason: only the bound failed");
    }

    function test_withinBound_guardDown() public {
        hypeTwap.setReverts(true, false, false);
        (bool ok, IPriceGuard.Reason r) = guard.withinBound(address(usdc), 1e6, address(whype), 1e18, 50);
        assertFalse(ok);
        assertEq(uint8(r), uint8(IPriceGuard.Reason.Stale));
        (ok, r) = guard.withinBound(address(whype), 1e18, address(usdc), 1e6, 50);
        assertFalse(ok);
        assertEq(uint8(r), uint8(IPriceGuard.Reason.Stale));
    }

    function testFuzz_withinBound_matchesFormula(uint96 amountIn, uint96 amountOut, uint16 slip) public view {
        slip = uint16(bound(slip, 0, 12_000));
        (bool ok,) = guard.withinBound(address(usdc), amountIn, address(whype), amountOut, slip);
        uint256 vIn = amountIn; // USDC 6dp, price 1e18 -> value in USDC base units
        uint256 vOut = (uint256(amountOut) * _px(address(whype))) / (1e18 * 1e12);
        uint256 s = slip > 10_000 ? 10_000 : slip;
        assertEq(ok, vOut * 10_000 >= vIn * (10_000 - s));
    }

    // ------------------------------------------------------------------ extra sources

    function _addSource(MockPriceSource s) internal {
        vm.prank(gov);
        guard.proposeSource("HYPE", address(s));
        vm.warp(block.timestamp + DELAY);
        guard.activateSource("HYPE", address(s));
    }

    function test_source_canOnlyTighten() public {
        MockPriceSource s = new MockPriceSource();
        uint256 px = _px(address(whype));
        s.set(true, px, false);
        _addSource(s);
        assertEq(guard.sourcesOf("HYPE").length, 1);
        assertEq(_px(address(whype)), px, "an agreeing source does not move the price");

        s.set(true, (px * 102) / 100, false);
        _assertReason(address(whype), IPriceGuard.Reason.VenuesDisagree);
        s.set(false, px, false);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
        s.set(true, px, true);
        _assertReason(address(whype), IPriceGuard.Reason.SourceReverted);
    }

    function testFuzz_source_neverLoosens(uint256 srcPx, bool srcOk, bool srcRevert, int24 drift) public {
        drift = int24(bound(drift, -400, 400));
        MockPriceSource s = new MockPriceSource();
        s.set(srcOk, srcPx, srcRevert);
        hypeAgree.setSpotTick(HYPE_TICK + drift);
        (bool baseOk,,) = guard.check(address(whype));
        _addSource(s);
        (bool withSource,,) = guard.check(address(whype));
        assertTrue(!withSource || baseOk, "a source turned a failing check into a passing one");
    }

    function test_source_lifecycle() public {
        MockPriceSource s = new MockPriceSource();
        vm.startPrank(gov);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.UnknownRoute.selector, bytes32("NOPE")));
        guard.proposeSource("NOPE", address(s));
        vm.expectRevert(IPriceGuard.ZeroAddress.selector);
        guard.proposeSource("HYPE", address(0));
        guard.proposeSource("HYPE", address(s));
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.SourceKnown.selector, address(s)));
        guard.proposeSource("HYPE", address(s));
        vm.stopPrank();

        uint64 at = uint64(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.TooEarly.selector, at));
        guard.activateSource("HYPE", address(s));
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.SourceUnknown.selector, address(1)));
        guard.activateSource("HYPE", address(1));

        vm.prank(gov);
        guard.removeSource("HYPE", address(s)); // removes the pending proposal
        vm.warp(at);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.SourceUnknown.selector, address(s)));
        guard.activateSource("HYPE", address(s));

        vm.prank(gov);
        guard.proposeSource("HYPE", address(s));
        vm.warp(block.timestamp + DELAY + guard.PROPOSAL_TTL() + 1);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.ProposalExpired.selector, bytes32("HYPE"), address(s)));
        guard.activateSource("HYPE", address(s));
    }

    function test_source_maxThree_andRemoveActive() public {
        MockPriceSource[4] memory ss;
        uint256 px = _px(address(whype));
        for (uint256 i; i < 4; ++i) {
            ss[i] = new MockPriceSource();
            ss[i].set(true, px, false);
        }
        for (uint256 i; i < 3; ++i) {
            _addSource(ss[i]);
        }
        vm.prank(gov);
        vm.expectRevert(IPriceGuard.TooManySources.selector);
        guard.proposeSource("HYPE", address(ss[3]));
        vm.startPrank(gov);
        guard.removeSource("HYPE", address(ss[0]));
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.SourceUnknown.selector, address(ss[0])));
        guard.removeSource("HYPE", address(ss[0]));
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.SourceKnown.selector, address(ss[1])));
        guard.proposeSource("HYPE", address(ss[1]));
        vm.stopPrank();
        assertEq(guard.sourcesOf("HYPE").length, 2);
    }

    function test_source_activateRespectsCapAtActivation() public {
        MockPriceSource[4] memory ss;
        for (uint256 i; i < 4; ++i) {
            ss[i] = new MockPriceSource();
        }
        vm.startPrank(gov);
        for (uint256 i; i < 3; ++i) {
            guard.proposeSource("HYPE", address(ss[i]));
        }
        guard.proposeSource("HYPE", address(ss[3])); // pending count is not capped, active count is
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        for (uint256 i; i < 3; ++i) {
            guard.activateSource("HYPE", address(ss[i]));
        }
        vm.expectRevert(IPriceGuard.TooManySources.selector);
        guard.activateSource("HYPE", address(ss[3]));
    }

    // ------------------------------------------------------------------ ratio bound

    function _ratioGuard(uint256 lo, uint256 hi, uint256 hardCap) internal returns (PriceGuard g) {
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = "HYPE";
        ids[1] = "KNTQ";
        IPriceGuard.Route[] memory rs = new IPriceGuard.Route[](2);
        rs[0] = guard.routeOf("HYPE");
        rs[1] = guard.routeOf("KNTQ");
        rs[1].ratioLoX18 = lo;
        rs[1].ratioHiX18 = hi;
        g = new PriceGuard(address(allowlist), gov, address(stateView), 120, 50, ids, rs, hardCap);
    }

    function test_ratioBound_failsOutsideRange() public {
        // KNTQ trades near 0.02 WHYPE
        PriceGuard g = _ratioGuard(0.03e18, 0.05e18, 0.06e18);
        (bool ok,, IPriceGuard.Reason r) = g.check(address(kntq));
        assertFalse(ok);
        assertEq(uint8(r), uint8(IPriceGuard.Reason.RatioBound));
        g = _ratioGuard(0.01e18, 0.03e18, 0.06e18);
        (ok,,) = g.check(address(kntq));
        assertTrue(ok);
        (uint256 lo, uint256 hi) = g.ratioBound(address(kntq));
        assertEq(lo, 0.01e18);
        assertEq(hi, 0.03e18);
    }

    function test_raiseRatioHi_rules() public {
        PriceGuard g = _ratioGuard(0.01e18, 1e18, 1.02e18);
        vm.startPrank(gov);
        vm.expectRevert(IPriceGuard.StepTooLarge.selector);
        g.raiseRatioHi("KNTQ", 1.011e18);
        vm.expectRevert(IPriceGuard.StepTooLarge.selector);
        g.raiseRatioHi("KNTQ", 1e18);
        g.raiseRatioHi("KNTQ", 1.01e18);
        assertEq(g.routeOf("KNTQ").ratioHiX18, 1.01e18);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.TooEarly.selector, uint64(block.timestamp + 1 days)));
        g.raiseRatioHi("KNTQ", 1.02e18);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(IPriceGuard.AboveHardCap.selector);
        g.raiseRatioHi("KNTQ", 1.0201e18);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        g.raiseRatioHi("HYPE", 1e18);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.UnknownRoute.selector, bytes32("NOPE")));
        g.raiseRatioHi("NOPE", 1e18);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ constructor and access

    function test_constructor_rejects() public {
        bytes32[] memory ids = new bytes32[](1);
        IPriceGuard.Route[] memory rs = new IPriceGuard.Route[](1);
        IPriceGuard.Route memory good = guard.routeOf("HYPE");

        vm.expectRevert(IPriceGuard.ZeroAddress.selector);
        new PriceGuard(address(0), gov, address(0), 120, 50, ids, rs, 0);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadWindow.selector, uint32(59)));
        new PriceGuard(address(allowlist), gov, address(0), 59, 50, ids, rs, 0);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadWindow.selector, uint32(301)));
        new PriceGuard(address(allowlist), gov, address(0), 301, 50, ids, rs, 0);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadBand.selector, uint16(9)));
        new PriceGuard(address(allowlist), gov, address(0), 120, 9, ids, rs, 0);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadBand.selector, uint16(501)));
        new PriceGuard(address(allowlist), gov, address(0), 120, 501, ids, rs, 0);
        vm.expectRevert(IPriceGuard.LengthMismatch.selector);
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, new bytes32[](2), rs, 0);

        ids[0] = "USDC";
        rs[0] = good;
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("USDC")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);

        ids[0] = "HYPE";
        rs[0] = good;
        rs[0].twapKind = IPriceGuard.PoolKind.UniV4;
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);

        rs[0] = good;
        rs[0].quoteAsset = address(whype);
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);

        rs[0] = good;
        rs[0].agreeKind = IPriceGuard.PoolKind.UniV4;
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);

        rs[0] = good;
        rs[0].ratioLoX18 = 2;
        rs[0].ratioHiX18 = 1;
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);

        rs[0] = good;
        rs[0].ratioHiX18 = 2e18;
        vm.expectRevert(IPriceGuard.AboveHardCap.selector);
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 1e18);

        ids[0] = "KNTQ";
        rs[0] = guard.routeOf("KNTQ"); // quoted in WHYPE with no HYPE route
        vm.expectRevert(abi.encodeWithSelector(IPriceGuard.BadRoute.selector, bytes32("HYPE")));
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);
    }

    function test_v4AgreePool_viaStateView() public {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = "HYPE";
        IPriceGuard.Route[] memory rs = new IPriceGuard.Route[](1);
        rs[0] = guard.routeOf("HYPE");
        rs[0].agreePool = address(0);
        rs[0].agreeKind = IPriceGuard.PoolKind.UniV4;
        rs[0].agreeV4Id = keccak256("pool");
        vm.expectRevert(IPriceGuard.ZeroAddress.selector);
        new PriceGuard(address(allowlist), gov, address(0), 120, 50, ids, rs, 0);
        PriceGuard g = new PriceGuard(address(allowlist), gov, address(stateView), 120, 50, ids, rs, 0);
        stateView.set(keccak256("pool"), HYPE_TICK);
        (bool ok,,) = g.check(address(whype));
        assertTrue(ok);
        stateView.setReverts(true);
        (ok,,) = g.check(address(whype));
        assertFalse(ok);
    }

    function testFuzz_nonGovernor(address caller) public {
        vm.assume(caller != gov);
        vm.startPrank(caller);
        vm.expectRevert(IPriceGuard.NotGovernor.selector);
        guard.proposeSource("HYPE", address(1));
        vm.expectRevert(IPriceGuard.NotGovernor.selector);
        guard.removeSource("HYPE", address(1));
        vm.expectRevert(IPriceGuard.NotGovernor.selector);
        guard.raiseRatioHi("KNTQ", 1);
        vm.stopPrank();
    }

    function testFuzz_check_neverReverts(int24 twap, int24 spot, uint128 liq) public {
        twap = int24(bound(twap, -887272, 887272));
        spot = int24(bound(spot, -887272, 887272));
        hypeTwap.setTwapTick(twap);
        hypeAgree.setSpotTick(spot);
        hypeTwap.setLiquidity(liq);
        guard.check(address(whype));
        guard.check(address(kntq));
    }
}
