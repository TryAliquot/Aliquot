// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "../Base.t.sol";
import {TagRouter} from "../../src/TagRouter.sol";
import {ITagRouter} from "../../src/interfaces/ITagRouter.sol";
import {IMixRegistry} from "../../src/interfaces/IMixRegistry.sol";
import {AssetAllowlist} from "../../src/AssetAllowlist.sol";
import {MixRegistry} from "../../src/MixRegistry.sol";
import {MockERC20, MockWHYPE, MockVenue, MockPool} from "../mocks/Mocks.sol";

/// @notice Drives random payments through random failure modes.
contract RouterHandler is Test {
    address internal constant NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    uint32 internal constant LEG_GAS = 600_000;

    TagRouter public router;
    MixRegistry public mixes;
    AssetAllowlist public allowlist;
    MockERC20 public usdc;
    MockWHYPE public whype;
    MockERC20 public kntq;
    MockVenue public venue;
    MockPool public kntqTwap;
    address public gov;
    address public feeVault;

    address[3] public recipients;
    uint256 public paidUsdc; // USDC paid in
    uint256 public paidHype; // native HYPE paid in
    uint256 public donatedUsdc;
    uint256 public payments;
    uint256 public reverted;

    constructor(
        TagRouter r,
        MixRegistry m,
        AssetAllowlist a,
        MockERC20 u,
        MockWHYPE w,
        MockERC20 k,
        MockVenue v,
        MockPool kt,
        address g,
        address fv
    ) {
        router = r;
        mixes = m;
        allowlist = a;
        usdc = u;
        whype = w;
        kntq = k;
        venue = v;
        kntqTwap = kt;
        gov = g;
        feeVault = fv;
        for (uint256 i; i < 3; ++i) {
            recipients[i] = makeAddr(string(abi.encodePacked("recipient", i)));
        }
    }

    function setMix(uint256 who, uint16 wBps, uint16 kBps, bool native) external {
        address to = recipients[who % 3];
        wBps = uint16(bound(wBps, 0, 10_000));
        kBps = uint16(bound(kBps, 0, 10_000 - wBps));
        uint16 uBps = 10_000 - wBps - kBps;
        IMixRegistry.Leg[] memory tmp = new IMixRegistry.Leg[](3);
        uint256 n;
        if (uBps != 0) tmp[n++] = IMixRegistry.Leg(address(usdc), uBps, 0, false);
        if (wBps != 0) tmp[n++] = IMixRegistry.Leg(address(whype), wBps, 0, native);
        if (kBps != 0) tmp[n++] = IMixRegistry.Leg(address(kntq), kBps, 0, false);
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](n);
        for (uint256 i; i < n; ++i) {
            legs[i] = tmp[i];
        }
        vm.prank(to);
        mixes.setMix(legs);
    }

    function setVenueMode(uint8 mode, uint16 shortBps) external {
        venue.setMode(MockVenue.Mode(bound(mode, 0, 5)));
        venue.setShortBps(bound(shortBps, 0, 500));
    }

    function toggleKntqGuard(bool down) external {
        kntqTwap.setReverts(down, false, false);
    }

    function toggleConversions(bool off) external {
        vm.prank(gov);
        allowlist.setConversionsOff(off);
    }

    function donate(uint96 amount) external {
        amount = uint96(bound(amount, 0, 1_000e6));
        usdc.mint(address(router), amount);
        donatedUsdc += amount;
    }

    function payUsdc(uint256 who, uint256 amount) external {
        address to = recipients[who % 3];
        amount = bound(amount, 1, 10_000e6);
        ITagRouter.PayParams memory p = _base(to, address(usdc), amount);
        p.steps = _steps(to, address(usdc), amount);
        usdc.mint(address(this), amount);
        usdc.approve(address(router), amount);
        try router.pay(p) {
            paidUsdc += amount;
            ++payments;
        } catch {
            ++reverted;
        }
    }

    function payHype(uint256 who, uint256 amount) external {
        address to = recipients[who % 3];
        amount = bound(amount, 1, 400 ether);
        ITagRouter.PayParams memory p = _base(to, NATIVE, amount);
        p.steps = _steps(to, address(whype), amount);
        vm.deal(address(this), amount);
        try router.pay{value: amount}(p) {
            paidHype += amount;
            ++payments;
        } catch {
            ++reverted;
        }
    }

    // ------------------------------------------------------------------ quote-service stand-in

    function _base(address to, address tokenIn, uint256 amount) internal view returns (ITagRouter.PayParams memory p) {
        p.expectedDestination = to;
        p.tokenIn = tokenIn;
        p.amountIn = amount;
        p.deadline = uint64(block.timestamp + 60);
    }

    function _nets(address to, address working, uint256 amount)
        internal
        view
        returns (address[] memory outs, uint256[] memory nets, uint256 n)
    {
        (IMixRegistry.Leg[] memory legs, uint256 mask) = mixes.effectiveMix(to);
        uint16 fee = IFeeVaultLike(feeVault).feeBpsFor(to);
        outs = new address[](legs.length);
        nets = new uint256[](legs.length);
        uint256 allocated;
        for (uint256 i; i < legs.length; ++i) {
            uint256 legIn = i == legs.length - 1 ? amount - allocated : (amount * legs[i].bps) / 10_000;
            allocated += legIn;
            bool delisted = (mask >> i) & 1 == 1;
            if (legs[i].asset == working && !delisted) continue;
            uint256 j;
            while (j < n && outs[j] != legs[i].asset) ++j;
            if (j == n) outs[n++] = legs[i].asset;
            nets[j] += delisted ? legIn : legIn - (legIn * fee) / 10_000;
        }
    }

    function _steps(address to, address working, uint256 amount)
        internal
        view
        returns (ITagRouter.SwapStep[] memory steps)
    {
        (address[] memory outs, uint256[] memory nets, uint256 n) = _nets(to, working, amount);
        steps = new ITagRouter.SwapStep[](n);
        for (uint256 j; j < n; ++j) {
            steps[j].assetOut = outs[j];
            if (outs[j] == working) continue; // delisted legs in the working asset: no swap needed
            steps[j].target = address(venue);
            steps[j].data = abi.encodeCall(MockVenue.swap, (working, outs[j], nets[j]));
            steps[j].amountIn = nets[j];
            steps[j].minOut = (venue.quote(working, outs[j], nets[j]) * 98) / 100;
            steps[j].gasBudget = LEG_GAS;
        }
    }

    receive() external payable {}
}

interface IFeeVaultLike {
    function feeBpsFor(address) external view returns (uint16);
}

contract RouterInvariantTest is BaseTest {
    RouterHandler internal handler;

    function setUp() public override {
        super.setUp();
        vm.startPrank(gov);
        feeVault.setSinksOnce(makeAddr("w"), makeAddr("t"), makeAddr("b"), makeAddr("u"));
        feeVault.setFeeBps(50);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        feeVault.applyFeeBps();

        handler =
            new RouterHandler(router, mixes, allowlist, usdc, whype, kntq, venue, kntqTwap, gov, address(feeVault));
        targetContract(address(handler));
        bytes4[] memory sels = new bytes4[](7);
        sels[0] = RouterHandler.setMix.selector;
        sels[1] = RouterHandler.setVenueMode.selector;
        sels[2] = RouterHandler.toggleKntqGuard.selector;
        sels[3] = RouterHandler.toggleConversions.selector;
        sels[4] = RouterHandler.donate.selector;
        sels[5] = RouterHandler.payUsdc.selector;
        sels[6] = RouterHandler.payHype.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sels}));
    }

    /// @notice I-1: the router holds nothing after any call. Donations sit only until the next payment sweeps them.
    function invariant_routerHoldsOnlyUnsweptDonations() public view {
        assertEq(whype.balanceOf(address(router)), 0);
        assertEq(kntq.balanceOf(address(router)), 0);
        assertEq(address(router).balance, 0);
        assertLe(usdc.balanceOf(address(router)), handler.donatedUsdc());
    }

    /// @notice I-2: no allowance from the router survives a call.
    function invariant_noAllowances() public view {
        assertEq(usdc.allowance(address(router), address(venue)), 0);
        assertEq(whype.allowance(address(router), address(venue)), 0);
        assertEq(kntq.allowance(address(router), address(venue)), 0);
    }

    /// @notice I-3: fees never exceed MAX_FEE_BPS of what was paid in.
    function invariant_feeBounded() public view {
        assertLe(usdc.balanceOf(address(feeVault)) * 10_000, handler.paidUsdc() * 50);
        assertLe(whype.balanceOf(address(feeVault)) * 10_000, handler.paidHype() * 50);
    }

    /// @notice I-4: every unit of USDC paid in reached a recipient, the fee vault, or was used in a swap.
    /// USDC is only ever minted by the mock venue as swap output, so this bounds the USDC side.
    function invariant_valueConserved_noUsdcLeak() public view {
        uint256 held;
        for (uint256 i; i < 3; ++i) {
            held += usdc.balanceOf(handler.recipients(i));
        }
        held += usdc.balanceOf(address(feeVault)) + usdc.balanceOf(address(router));
        assertGe(
            held + usdc.balanceOf(address(venue)),
            handler.paidUsdc() + handler.donatedUsdc() - usdc.balanceOf(address(handler))
        );
    }

    /// @notice I-5 (liveness): a payment in an allowlisted asset always settles, whatever venues, guards or the
    /// conversions switch do. The ladder ends at pass-through, never at a revert.
    function invariant_allowlistedPaymentsNeverRevert() public view {
        assertEq(handler.reverted(), 0);
    }

    function afterInvariant() external view {
        // record depth: the suite is only meaningful if payments actually ran
        assertGt(handler.payments() + handler.reverted(), 0);
    }
}
