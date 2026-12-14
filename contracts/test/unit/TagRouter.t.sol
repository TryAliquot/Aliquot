// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {BaseTest} from "../Base.t.sol";
import {TagRouter} from "../../src/TagRouter.sol";
import {ITagRouter} from "../../src/interfaces/ITagRouter.sol";
import {IMixRegistry} from "../../src/interfaces/IMixRegistry.sol";
import {MockERC20, MockVenue, RejectNative, FeeOnTransferERC20} from "../mocks/Mocks.sol";

contract TagRouterTest is BaseTest {
    address internal bob = makeAddr("bob");

    struct Leg {
        address asset;
        uint256 amount;
        uint8 rung;
        uint256 fee;
    }

    // ------------------------------------------------------------------ helpers

    function _legIns(uint256 amount) internal pure returns (uint256 u, uint256 w, uint256 k) {
        u = (amount * 5000) / 10_000;
        w = (amount * 3000) / 10_000;
        k = amount - u - w;
    }

    function _net(uint256 x, uint16 feeBps) internal pure returns (uint256) {
        return x - (x * feeBps) / 10_000;
    }

    /// @dev mix3 paid in USDC: USDC leg is fast path, WHYPE and KNTQ legs are converted.
    function _usdcParams(address to, uint256 amount, uint16 feeBps)
        internal
        view
        returns (ITagRouter.PayParams memory p)
    {
        p = _params(to, address(usdc), amount);
        (, uint256 w, uint256 k) = _legIns(amount);
        p.steps = new ITagRouter.SwapStep[](2);
        uint256 wn = _net(w, feeBps);
        uint256 kn = _net(k, feeBps);
        p.steps[0] =
            _step(address(usdc), address(whype), wn, (venue.quote(address(usdc), address(whype), wn) * 99) / 100);
        p.steps[1] = _step(address(usdc), address(kntq), kn, (venue.quote(address(usdc), address(kntq), kn) * 99) / 100);
    }

    /// @dev mix3 paid in native HYPE: WHYPE leg is fast path, USDC and KNTQ legs converted, with fallbacks to USDC.
    function _hypeParams(address to, uint256 amount, bool withFallbacks)
        internal
        view
        returns (ITagRouter.PayParams memory p)
    {
        p = _params(to, NATIVE, amount);
        (uint256 u,, uint256 k) = _legIns(amount);
        p.steps = new ITagRouter.SwapStep[](2);
        p.steps[0] = _step(address(whype), address(usdc), u, (venue.quote(address(whype), address(usdc), u) * 99) / 100);
        p.steps[1] = _step(address(whype), address(kntq), k, (venue.quote(address(whype), address(kntq), k) * 99) / 100);
        if (withFallbacks) {
            p.fallbackSteps = new ITagRouter.SwapStep[](1);
            ITagRouter.SwapStep memory fb = _step(address(whype), address(usdc), k, 0);
            fb.assetOut = address(kntq); // keyed by the asset it backs
            p.fallbackSteps[0] = fb;
        }
    }

    function _legs(Vm.Log[] memory logs) internal pure returns (Leg[] memory out, uint8[] memory notices) {
        bytes32 legSig = ITagRouter.LegSettled.selector;
        bytes32 noticeSig = ITagRouter.Notice.selector;
        uint256 n;
        uint256 m;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == legSig) ++n;
            if (logs[i].topics[0] == noticeSig) ++m;
        }
        out = new Leg[](n);
        notices = new uint8[](m);
        n = 0;
        m = 0;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == legSig) {
                (address a, uint256 amt, uint8 rung, uint256 fee,) =
                    abi.decode(logs[i].data, (address, uint256, uint8, uint256, uint256));
                out[n++] = Leg(a, amt, rung, fee);
            } else if (logs[i].topics[0] == noticeSig) {
                (,, uint8 reason) = abi.decode(logs[i].data, (address, address, uint8));
                notices[m++] = reason;
            }
        }
    }

    function _pay(ITagRouter.PayParams memory p) internal returns (Leg[] memory legs, uint8[] memory notices) {
        vm.recordLogs();
        vm.prank(payer);
        router.pay{value: p.tokenIn == NATIVE ? p.amountIn : 0}(p);
        (legs, notices) = _legs(vm.getRecordedLogs());
        _assertRouterEmpty();
    }

    function _enableFee(uint16 bps) internal {
        vm.startPrank(gov);
        feeVault.setSinksOnce(makeAddr("w"), makeAddr("t"), makeAddr("b"), makeAddr("u"));
        feeVault.setFeeBps(bps);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        feeVault.applyFeeBps();
    }

    function _valueUsdc(address who) internal view returns (uint256) {
        return usdc.balanceOf(who) + (whype.balanceOf(who) + who.balance) * _px(address(whype)) / 1e30
            + kntq.balanceOf(who) * _px(address(kntq)) / 1e30;
    }

    // ------------------------------------------------------------------ constructor and surface

    function test_constructor_rejects() public {
        vm.expectRevert(TagRouter.ZeroAddress.selector);
        new TagRouter(
            address(0),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(0),
            address(0),
            LEG_GAS
        );
        vm.expectRevert(ITagRouter.FeatureOff.selector);
        new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(1),
            address(0),
            LEG_GAS
        );
        vm.expectRevert(ITagRouter.FeatureOff.selector);
        new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(0),
            address(1),
            LEG_GAS
        );
        vm.expectRevert(abi.encodeWithSelector(TagRouter.BadGasBudget.selector, uint32(1)));
        new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(0),
            address(0),
            1
        );
        vm.expectRevert(abi.encodeWithSelector(TagRouter.BadGasBudget.selector, uint32(20_000_000)));
        new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(0),
            address(0),
            20_000_000
        );
    }

    function test_surface() public view {
        assertEq(router.VERSION(), "1.0");
        assertEq(router.LEG_GAS_BUDGET(), LEG_GAS);
        assertEq(router.USDC(), address(usdc));
        assertEq(router.WHYPE(), address(whype));
    }

    function test_runStep_onlySelf() public {
        vm.expectRevert(ITagRouter.OnlySelf.selector);
        router._runStep("");
    }

    function test_receive_onlyFromWhype() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        (bool ok,) = address(router).call{value: 1 ether}("");
        assertFalse(ok);
    }

    // ------------------------------------------------------------------ fast path

    function test_fastPath_defaultMix_usdc() public {
        _fund(payer, address(usdc), 100e6);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_params(alice, address(usdc), 100e6));
        assertEq(usdc.balanceOf(alice), 100e6);
        assertEq(legs.length, 1);
        assertEq(legs[0].rung, 0);
        assertEq(legs[0].fee, 0);
        assertEq(notices.length, 0);
        assertEq(router.receiptNonce(), 1);
    }

    function test_fastPath_hasNoFee_evenWithFeeOn() public {
        _enableFee(50);
        _fund(payer, address(usdc), 100e6);
        _pay(_params(alice, address(usdc), 100e6));
        assertEq(usdc.balanceOf(alice), 100e6);
        assertEq(usdc.balanceOf(address(feeVault)), 0);
    }

    function test_receiptIds_unique() public {
        _fund(payer, address(usdc), 2e6);
        vm.startPrank(payer);
        bytes32 a = router.pay(_params(alice, address(usdc), 1e6));
        bytes32 b = router.pay(_params(alice, address(usdc), 1e6));
        vm.stopPrank();
        assertTrue(a != b);
        assertEq(a, keccak256(abi.encode(block.chainid, address(router), uint256(1))));
    }

    // ------------------------------------------------------------------ rung 1

    function test_mix3_paidInUsdc_settlesAsSet() public {
        _mix3(alice);
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_usdcParams(alice, 1_000e6, 0));
        assertEq(notices.length, 0);
        assertEq(legs.length, 3);
        assertEq(legs[0].rung, 0);
        assertEq(legs[1].rung, 1);
        assertEq(legs[2].rung, 1);
        assertEq(usdc.balanceOf(alice), 500e6);
        assertApproxEqRel(_valueUsdc(alice), 1_000e6, 0.001e18);
        assertGt(kntq.balanceOf(alice), 0);
        assertGt(whype.balanceOf(alice), 0);
    }

    function test_mix3_feeOnlyOnConvertedLegs() public {
        _enableFee(50);
        _mix3(alice);
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs,) = _pay(_usdcParams(alice, 1_000e6, 50));
        // 0.5% of the 500 USDC converted
        assertEq(usdc.balanceOf(address(feeVault)), 2.5e6);
        assertEq(legs[1].fee + legs[2].fee, 2.5e6);
        assertEq(legs[0].fee, 0);
    }

    function test_feeTier1_discounted() public {
        _enableFee(50);
        MockStakeLocal s = new MockStakeLocal();
        s.set(alice, 1);
        vm.prank(gov);
        feeVault.setStakeOnce(address(s));
        _mix3(alice);
        _fund(payer, address(usdc), 1_000e6);
        _pay(_usdcParams(alice, 1_000e6, 30));
        assertEq(usdc.balanceOf(address(feeVault)), 1.5e6);
    }

    function test_mix3_paidInNativeHype() public {
        _mix3(alice);
        uint256 amt = 40 ether; // about $1,000
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_hypeParams(alice, amt, true));
        assertEq(notices.length, 0);
        assertEq(whype.balanceOf(alice), 12 ether, "fast path WHYPE");
        assertEq(legs[0].rung, 0, "fast path emits first");
        assertEq(legs[1].rung, 1);
        assertEq(legs[2].rung, 1);
        assertApproxEqRel(_valueUsdc(alice), 1_000e6, 0.002e18);
    }

    function test_universalRouterPrefundPath() public {
        IMixRegistry.Leg[] memory l = new IMixRegistry.Leg[](1);
        l[0] = _leg(address(whype), 10_000);
        _setMix(alice, l);
        _fund(payer, address(usdc), 100e6);
        ITagRouter.PayParams memory p = _params(alice, address(usdc), 100e6);
        p.steps = new ITagRouter.SwapStep[](1);
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(address(usdc), address(whype), uint256(100e6));
        p.steps[0] = ITagRouter.SwapStep({
            target: address(venue),
            data: abi.encodeCall(MockVenue.execute, (hex"00", inputs, block.timestamp)),
            assetOut: address(whype),
            amountIn: 100e6,
            minOut: 1,
            gasBudget: LEG_GAS
        });
        (Leg[] memory legs,) = _pay(p);
        assertEq(legs[0].rung, 1);
        assertEq(whype.balanceOf(alice), venue.quote(address(usdc), address(whype), 100e6));
    }

    // ------------------------------------------------------------------ native delivery

    function test_deliverNative_toEoa() public {
        IMixRegistry.Leg[] memory l = new IMixRegistry.Leg[](1);
        l[0] = IMixRegistry.Leg({asset: address(whype), bps: 10_000, maxSlippageBps: 0, deliverNative: true});
        _setMix(alice, l);
        _fund(payer, NATIVE, 1 ether);
        (Leg[] memory legs,) = _pay(_params(alice, NATIVE, 1 ether));
        assertEq(alice.balance, 1 ether);
        assertEq(legs[0].asset, NATIVE);
    }

    function test_deliverNative_rejected_fallsBackToWhype() public {
        RejectNative r = new RejectNative();
        IMixRegistry.Leg[] memory l = new IMixRegistry.Leg[](1);
        l[0] = IMixRegistry.Leg({asset: address(whype), bps: 10_000, maxSlippageBps: 0, deliverNative: true});
        _setMix(address(r), l);
        _fund(payer, NATIVE, 1 ether);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_params(address(r), NATIVE, 1 ether));
        assertEq(whype.balanceOf(address(r)), 1 ether);
        assertEq(notices[0], 7);
        assertEq(legs[0].asset, address(whype));
    }

    // ------------------------------------------------------------------ the ladder

    function test_slippage_fallsToUsdc_noFee() public {
        _enableFee(50);
        _mix3(alice);
        venue.setMode(MockVenue.Mode.ShortPay);
        venue.setShortBps(200); // 2%: below the payer's 1% minOut
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_usdcParams(alice, 1_000e6, 50));
        assertEq(usdc.balanceOf(alice), 1_000e6, "everything as USDC, gross, no fee");
        assertEq(usdc.balanceOf(address(feeVault)), 0, "fee rolled back with the failed step");
        assertEq(legs[1].rung, 2);
        assertEq(legs[2].rung, 2);
        assertEq(notices[0], 1);
    }

    function test_guardBound_catchesPayerZeroMinOut() public {
        _mix3(alice);
        venue.setMode(MockVenue.Mode.ShortPay);
        venue.setShortBps(500);
        ITagRouter.PayParams memory p = _usdcParams(alice, 1_000e6, 0);
        p.steps[0].minOut = 0;
        p.steps[1].minOut = 0;
        _fund(payer, address(usdc), 1_000e6);
        (, uint8[] memory notices) = _pay(p);
        assertEq(usdc.balanceOf(alice), 1_000e6);
        assertEq(notices[0], 1, "bound failed with good prices: slippage");
    }

    function test_guardDown_fallsToUsdc() public {
        _mix3(alice);
        kntqTwap.setReverts(true, false, false);
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_usdcParams(alice, 1_000e6, 0));
        assertEq(legs[2].rung, 2);
        assertEq(legs[2].asset, address(usdc));
        assertEq(legs[1].rung, 1, "WHYPE leg still settles");
        assertEq(notices[0], 2);
    }

    function test_quoteDeclinedStep_fallsToUsdc() public {
        _mix3(alice);
        ITagRouter.PayParams memory p = _usdcParams(alice, 1_000e6, 0);
        p.steps[1].target = address(0);
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs,) = _pay(p);
        assertEq(legs[2].rung, 2);
    }

    function test_venueModes_fallToUsdc() public {
        MockVenue.Mode[4] memory modes =
            [MockVenue.Mode.Revert, MockVenue.Mode.BurnGas, MockVenue.Mode.OverPull, MockVenue.Mode.TakeOutput];
        _mix3(alice);
        for (uint256 i; i < modes.length; ++i) {
            venue.setMode(modes[i]);
            address to = makeAddr(string(abi.encode(i)));
            _mix3(to);
            _fund(payer, address(usdc), 1_000e6);
            (Leg[] memory legs, uint8[] memory notices) = _pay(_usdcParams(to, 1_000e6, 0));
            assertEq(usdc.balanceOf(to), 1_000e6);
            assertEq(legs[1].rung, 2);
            assertEq(notices[0], 4);
        }
    }

    function test_legCap_fallsToUsdc() public {
        _mix3(alice);
        uint256 amt = 20_000e6; // KNTQ leg 4,000 USDC > 2,500 cap
        _fund(payer, address(usdc), amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_usdcParams(alice, amt, 0));
        assertEq(legs[2].rung, 2);
        assertEq(notices[0], 6);
        assertEq(legs[1].rung, 1);
    }

    function test_hype_kntqFails_fallbackToUsdc() public {
        _mix3(alice);
        kntqTwap.setReverts(true, false, false);
        uint256 amt = 40 ether;
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_hypeParams(alice, amt, true));
        assertEq(legs[2].rung, 2);
        assertEq(legs[2].asset, address(usdc));
        assertEq(notices[0], 2);
        assertEq(kntq.balanceOf(alice), 0);
    }

    function test_hype_noFallback_passThrough() public {
        _mix3(alice);
        kntqTwap.setReverts(true, false, false);
        uint256 amt = 40 ether;
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs,) = _pay(_hypeParams(alice, amt, false));
        assertEq(legs[2].rung, 3);
        assertEq(legs[2].asset, address(whype));
        (,, uint256 k) = _legIns(amt);
        assertEq(whype.balanceOf(alice), 12 ether + k);
    }

    function test_hype_fallbackAlsoFails_passThrough() public {
        _mix3(alice);
        venue.setMode(MockVenue.Mode.Revert);
        uint256 amt = 40 ether;
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs,) = _pay(_hypeParams(alice, amt, true));
        assertEq(legs[1].rung, 3);
        assertEq(legs[2].rung, 3);
        assertEq(whype.balanceOf(alice), amt);
    }

    function test_hypeGuardDown_everythingPassesThrough() public {
        _mix3(alice);
        hypeTwap.setReverts(true, false, false);
        uint256 amt = 40 ether;
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_hypeParams(alice, amt, true));
        assertEq(whype.balanceOf(alice), amt);
        assertEq(legs[1].rung, 3);
        assertEq(notices[0], 2);
    }

    function test_conversionsOff_passThrough() public {
        _mix3(alice);
        vm.prank(gov);
        allowlist.setConversionsOff(true);
        uint256 amt = 40 ether;
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(_hypeParams(alice, amt, true));
        assertEq(whype.balanceOf(alice), amt);
        assertEq(legs[0].rung, 0, "same asset still moves directly");
        assertEq(legs[1].rung, 3);
        assertEq(notices[0], 5);
    }

    function test_conversionsOff_unlistedToken_nothingSettles() public {
        vm.prank(gov);
        allowlist.setConversionsOff(true);
        MockERC20 x = new MockERC20("X", "X", 18);
        _fund(payer, address(x), 1e18);
        ITagRouter.PayParams memory p = _params(alice, address(x), 1e18);
        p.normalize = _step(address(x), address(usdc), 1e18, 0);
        vm.prank(payer);
        vm.expectRevert(ITagRouter.NothingSettles.selector);
        router.pay(p);
    }

    function test_delistedLeg_deliveredAsUsdc() public {
        _mix3(alice);
        vm.prank(gov);
        allowlist.removeAsset(address(kntq));
        ITagRouter.PayParams memory p = _usdcParams(alice, 1_000e6, 0);
        _fund(payer, address(usdc), 1_000e6);
        (Leg[] memory legs, uint8[] memory notices) = _pay(p);
        assertEq(usdc.balanceOf(alice), 700e6);
        assertEq(legs[2].rung, 2);
        assertEq(notices[0], 3);
    }

    function test_delistedLeg_paidInHype_ridesUsdcStep() public {
        _enableFee(50);
        _mix3(alice);
        vm.prank(gov);
        allowlist.removeAsset(address(kntq));
        uint256 amt = 40 ether;
        (uint256 u,, uint256 k) = _legIns(amt);
        ITagRouter.PayParams memory p = _params(alice, NATIVE, amt);
        uint256 net = _net(u, 50) + k; // the delisted leg carries no fee
        p.steps = new ITagRouter.SwapStep[](1);
        p.steps[0] = _step(address(whype), address(usdc), net, 1);
        _fund(payer, NATIVE, amt);
        (Leg[] memory legs, uint8[] memory notices) = _pay(p);
        assertEq(legs[0].rung, 0, "WHYPE fast path");
        assertEq(legs[1].rung, 1);
        assertEq(legs[2].rung, 2);
        assertEq(legs[2].fee, 0);
        assertEq(notices[0], 3);
        assertEq(whype.balanceOf(address(feeVault)), u - _net(u, 50));
    }

    // ------------------------------------------------------------------ normalize

    function test_normalize_unlistedToken() public {
        MockERC20 x = new MockERC20("X", "X", 18);
        venue.setRate(address(x), address(usdc), 2e6, 1e18); // $2
        _fund(payer, address(x), 10e18);
        ITagRouter.PayParams memory p = _params(alice, address(x), 10e18);
        p.normalize = _step(address(x), address(usdc), 10e18, 19e6);
        (Leg[] memory legs,) = _pay(p);
        assertEq(usdc.balanceOf(alice), 20e6, "working amount plus surplus");
        assertEq(legs.length, 2);
        assertEq(x.balanceOf(address(router)), 0);
    }

    function test_normalize_required_failed_mismatch() public {
        MockERC20 x = new MockERC20("X", "X", 18);
        venue.setRate(address(x), address(usdc), 2e6, 1e18);
        _fund(payer, address(x), 10e18);
        ITagRouter.PayParams memory p = _params(alice, address(x), 10e18);
        vm.startPrank(payer);
        vm.expectRevert(ITagRouter.NormalizeRequired.selector);
        router.pay(p);
        p.normalize = _step(address(x), address(usdc), 10e18, 21e6);
        vm.expectRevert(ITagRouter.NormalizeFailed.selector);
        router.pay(p);
        p.normalize = _step(address(x), address(whype), 10e18, 0);
        vm.expectRevert(ITagRouter.NormalizeFailed.selector);
        router.pay(p);
        p.normalize = _step(address(x), address(usdc), 11e18, 0);
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.StepAmountMismatch.selector, address(x), 10e18, 11e18));
        router.pay(p);
        vm.stopPrank();
    }

    function test_normalize_feeOnTransfer() public {
        FeeOnTransferERC20 x = new FeeOnTransferERC20();
        venue.setRate(address(x), address(usdc), 1e6, 1e18);
        _fund(payer, address(x), 100e18);
        ITagRouter.PayParams memory p = _params(alice, address(x), 100e18);
        p.normalize = _step(address(x), address(usdc), 98e18, 1);
        _pay(p);
        assertGt(usdc.balanceOf(alice), 0);
        assertGt(x.balanceOf(alice), 0, "unsold remainder swept to the recipient");
        assertEq(x.balanceOf(address(router)), 0);
    }

    // ------------------------------------------------------------------ validation

    function test_validation_reverts() public {
        _mix3(alice);
        _fund(payer, address(usdc), 10_000e6);
        ITagRouter.PayParams memory p = _usdcParams(alice, 1_000e6, 0);
        vm.startPrank(payer);

        ITagRouter.PayParams memory q = p;
        q.deadline = uint64(block.timestamp - 1);
        vm.expectRevert(ITagRouter.DeadlinePassed.selector);
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.amountIn = 0;
        vm.expectRevert(ITagRouter.ZeroAmount.selector);
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.expectedSplitsHash = bytes32(uint256(1));
        vm.expectRevert(ITagRouter.FeatureOff.selector);
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.linkId = bytes32(uint256(1));
        vm.expectRevert(ITagRouter.FeatureOff.selector);
        router.pay(q);

        q = _usdcParams(address(0), 1_000e6, 0);
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.DestinationMismatch.selector, address(0)));
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.steps[0].target = address(usdc);
        vm.expectRevert(
            abi.encodeWithSelector(ITagRouter.VenueNotAllowed.selector, address(usdc), MockVenue.swap.selector)
        );
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.steps[0].gasBudget = LEG_GAS + 1;
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.GasBudgetTooHigh.selector, LEG_GAS + 1));
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.steps[1] = q.steps[0];
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.DuplicateStep.selector, address(whype)));
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        ITagRouter.SwapStep[] memory one = new ITagRouter.SwapStep[](1);
        one[0] = q.steps[0];
        q.steps = one;
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.MissingStep.selector, address(kntq)));
        router.pay(q);

        q = _usdcParams(alice, 1_000e6, 0);
        q.steps[0].amountIn += 1;
        vm.expectRevert(
            abi.encodeWithSelector(ITagRouter.StepAmountMismatch.selector, address(whype), 300e6, 300e6 + 1)
        );
        router.pay(q);

        vm.deal(payer, 2 ether);
        q = _usdcParams(alice, 1_000e6, 0);
        vm.expectRevert(ITagRouter.BadMsgValue.selector);
        router.pay{value: 1}(q);
        vm.stopPrank();

        q = _params(alice, NATIVE, 1 ether);
        vm.prank(payer);
        vm.expectRevert(ITagRouter.BadMsgValue.selector);
        router.pay{value: 2 ether}(q);
    }

    function test_notEnoughGas_revertsWholePayment() public {
        _mix3(alice);
        _fund(payer, address(usdc), 1_000e6);
        ITagRouter.PayParams memory p = _usdcParams(alice, 1_000e6, 0);
        vm.prank(payer);
        vm.expectRevert(TagRouter.NotEnoughGas.selector);
        router.pay{gas: 700_000}(p);
    }

    function test_dust_zeroLegs() public {
        IMixRegistry.Leg[] memory l = new IMixRegistry.Leg[](3);
        l[0] = _leg(address(whype), 3000);
        l[1] = _leg(address(kntq), 2000);
        l[2] = _leg(address(usdc), 5000); // the rounding remainder lands on the fast path
        _setMix(alice, l);
        _fund(payer, address(usdc), 1);
        ITagRouter.PayParams memory p = _params(alice, address(usdc), 1);
        (Leg[] memory legs,) = _pay(p);
        assertEq(legs.length, 3);
        assertEq(usdc.balanceOf(alice), 1);
    }

    // ------------------------------------------------------------------ tags

    function test_payByTag() public {
        bytes32 node = _bindNative("bona", alice, bob);
        _fund(payer, address(usdc), 10e6);
        ITagRouter.PayParams memory p = _params(bob, address(usdc), 10e6);
        p.registryId = ELY;
        p.node = node;
        _pay(p);
        assertEq(usdc.balanceOf(bob), 10e6);

        p.expectedDestination = alice;
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(ITagRouter.DestinationMismatch.selector, bob));
        router.pay(p);
    }

    function test_payByTag_ownerChanged_reverts() public {
        bytes32 node = _bindNative("bona", alice, bob);
        nativeReg.set(uint256(node), payer, uint64(block.timestamp + 1 days));
        _fund(payer, address(usdc), 10e6);
        ITagRouter.PayParams memory p = _params(bob, address(usdc), 10e6);
        p.registryId = ELY;
        p.node = node;
        vm.prank(payer);
        vm.expectRevert();
        router.pay(p);
    }

    // ------------------------------------------------------------------ donations and permit2

    function test_donation_sweptNotBlocking() public {
        usdc.mint(address(router), 5e6);
        vm.deal(address(this), 1 ether);
        _fund(payer, address(usdc), 10e6);
        _pay(_params(alice, address(usdc), 10e6));
        assertEq(usdc.balanceOf(alice), 15e6);
    }

    function test_payWithPermit2() public {
        _fund(payer, address(usdc), 10e6);
        vm.prank(payer);
        usdc.approve(address(permit2), type(uint256).max);
        ITagRouter.PayParams memory p = _params(alice, address(usdc), 10e6);
        bytes32 witness = keccak256(abi.encode(router.PAY_WITNESS_TYPEHASH(), keccak256(abi.encode(p))));
        bytes memory sig = abi.encode(witness, payer, uint256(7));
        vm.prank(bob); // anyone may submit
        router.payWithPermit2(p, payer, 7, block.timestamp + 60, sig);
        assertEq(usdc.balanceOf(alice), 10e6);
        assertEq(permit2.lastWitness(), witness);

        // a submitter who changes the destination breaks the witness
        _fund(payer, address(usdc), 10e6);
        p.expectedDestination = bob;
        vm.expectRevert(bytes("sig"));
        router.payWithPermit2(p, payer, 7, block.timestamp + 60, sig);

        p.tokenIn = NATIVE;
        vm.expectRevert(ITagRouter.BadMsgValue.selector);
        router.payWithPermit2(p, payer, 7, block.timestamp + 60, sig);
    }

    // ------------------------------------------------------------------ fuzz

    function testFuzz_payUsdc_anyMix_routerEmpty(uint256 amount, uint16 wBps, uint16 kBps, uint8 venueShort) public {
        amount = bound(amount, 1, 50_000e6);
        wBps = uint16(bound(wBps, 0, 10_000));
        kBps = uint16(bound(kBps, 0, 10_000 - wBps));
        uint16 uBps = 10_000 - wBps - kBps;
        venue.setMode(MockVenue.Mode.ShortPay);
        venue.setShortBps(bound(venueShort, 0, 300));

        IMixRegistry.Leg[] memory tmp = new IMixRegistry.Leg[](3);
        uint256 n;
        if (uBps != 0) tmp[n++] = _leg(address(usdc), uBps);
        if (wBps != 0) tmp[n++] = _leg(address(whype), wBps);
        if (kBps != 0) tmp[n++] = _leg(address(kntq), kBps);
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](n);
        for (uint256 i; i < n; ++i) {
            legs[i] = tmp[i];
        }
        _setMix(alice, legs);

        ITagRouter.PayParams memory p = _params(alice, address(usdc), amount);
        p.steps = new ITagRouter.SwapStep[](n);
        uint256 allocated;
        uint256 s;
        for (uint256 i; i < n; ++i) {
            uint256 legIn = i == n - 1 ? amount - allocated : (amount * legs[i].bps) / 10_000;
            allocated += legIn;
            if (legs[i].asset == address(usdc)) continue;
            p.steps[s++] = _step(
                address(usdc), legs[i].asset, legIn, (venue.quote(address(usdc), legs[i].asset, legIn) * 98) / 100
            );
        }
        assembly {
            mstore(mload(add(p, 0x100)), s) // trim steps to the converted count
        }
        _fund(payer, address(usdc), amount);
        _pay(p);
        assertGe(_valueUsdc(alice) + 2, (amount * 9_650) / 10_000, "recipient value within the slippage bound");
    }
}

contract MockStakeLocal {
    mapping(address => uint8) public tierOf;

    function set(address w, uint8 t) external {
        tierOf[w] = t;
    }
}
