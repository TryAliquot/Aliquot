// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AssetAllowlist} from "../../src/AssetAllowlist.sol";
import {FeeVault} from "../../src/FeeVault.sol";
import {MixRegistry} from "../../src/MixRegistry.sol";
import {TagBinding} from "../../src/TagBinding.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {TagRouter} from "../../src/TagRouter.sol";
import {NativeTagAdapter} from "../../src/adapters/NativeTagAdapter.sol";
import {ShadowTagAdapter} from "../../src/adapters/ShadowTagAdapter.sol";
import {IAssetAllowlist} from "../../src/interfaces/IAssetAllowlist.sol";
import {IMixRegistry} from "../../src/interfaces/IMixRegistry.sol";
import {IPriceGuard} from "../../src/interfaces/IPriceGuard.sol";
import {ITagAdapter} from "../../src/interfaces/ITagAdapter.sol";
import {ITagRouter} from "../../src/interfaces/ITagRouter.sol";
import {ElysiumAddresses as A} from "../../script/Config.sol";

/// @notice Read-only fork tests against Elysium (99901) at a pinned block. They skip when ELY_RPC_URL is unset.
/// Nothing here signs or broadcasts; every write is local to the fork.
contract ElysiumForkTest is Test {
    uint256 internal constant FORK_BLOCK = 13_389_453;
    address internal gov = makeAddr("governor-safe");

    AssetAllowlist internal allowlist;
    PriceGuard internal guard;
    MixRegistry internal mixes;
    TagBinding internal binding;
    TagRouter internal router;
    FeeVault internal feeVault;

    function setUp() public {
        string memory url = vm.envOr("ELY_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(url, FORK_BLOCK);
        assertEq(block.chainid, 99_901);

        allowlist = new AssetAllowlist(gov, A.USDC, A.WHYPE, 2 days);
        feeVault = new FeeVault(gov, 2 days);
        mixes = new MixRegistry(address(allowlist));
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = keccak256("ely");
        ids[1] = keccak256("hl-shadow");
        ITagAdapter[] memory ads = new ITagAdapter[](2);
        ads[0] = new NativeTagAdapter(A.ELY_NAMES);
        ads[1] = new ShadowTagAdapter(A.HL_SHADOW);
        binding = new TagBinding(gov, 2 days, ids, ads, new uint64[](2));
        (bytes32[] memory rids, IPriceGuard.Route[] memory routes) = A.routes();
        guard = new PriceGuard(
            address(allowlist), gov, A.V4_STATE_VIEW, A.TWAP_WINDOW, A.AGREE_BAND_BPS, rids, routes, A.RATIO_HI_HARD_CAP
        );
        router = new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            A.PERMIT2,
            address(0),
            address(0),
            600_000
        );
    }

    /// @notice Brief row 25: the look-alike "Wrapped HYPE" never becomes a receive asset before the delay, and the
    /// governor can remove it in the same block.
    function test_lookalike() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(A.LOOKALIKE_WHYPE, 1_000e6, 50, "HYPE");
        assertFalse(allowlist.isActive(A.LOOKALIKE_WHYPE));
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](1);
        legs[0] = IMixRegistry.Leg(A.LOOKALIKE_WHYPE, 10_000, 0, false);
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.AssetNotActive.selector, A.LOOKALIKE_WHYPE));
        mixes.setMix(legs);
        vm.prank(gov);
        allowlist.removeAsset(A.LOOKALIKE_WHYPE);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, A.LOOKALIKE_WHYPE));
        allowlist.activate(id);
        assertEq(allowlist.info(A.USDC).decimals, 6);
        assertEq(allowlist.info(A.WHYPE).decimals, 18);
    }

    function test_priceGuard_hypeOnRealPools() public view {
        (bool ok, uint256 px, IPriceGuard.Reason r) = guard.check(A.WHYPE);
        assertTrue(ok, string.concat("HYPE guard failed, reason ", vm.toString(uint8(r))));
        console2.log("HYPE ref price (USDC x1e18)", px);
        assertGt(px, 1e18, "HYPE above $1");
        assertLt(px, 1_000e18, "HYPE below $1,000");
    }

    function test_priceGuard_kntqOnRealPools() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(A.KNTQ, 2_500e6, 150, "KNTQ");
        vm.warp(block.timestamp + 2 days);
        allowlist.activate(id);
        // warping moves block.timestamp past the pools' last observation; observe() extrapolates from the last
        // write, so the mean tick stays the last tick and the check must still be computable
        (bool ok, uint256 px, IPriceGuard.Reason r) = guard.check(A.KNTQ);
        console2.log("KNTQ ok / reason / price", ok, uint8(r), px);
        assertTrue(ok, "KNTQ guard should pass on the pinned block");
        assertGt(px, 0);
    }

    /// @notice kHYPE (decision D1, off by default): the route reads an Aero CL TWAP and a Uniswap v4 spot through
    /// StateView, and is held inside the kHYPE/WHYPE ratio bound.
    function test_priceGuard_khypeOnRealPools() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(A.KHYPE, 1_000e6, 100, "KHYPE");
        vm.warp(block.timestamp + 2 days);
        allowlist.activate(id);
        (bool ok, uint256 px, IPriceGuard.Reason r) = guard.check(A.KHYPE);
        console2.log("kHYPE ok / reason / price", ok, uint8(r), px);
        assertTrue(r != IPriceGuard.Reason.NoRoute);
        if (ok) {
            (bool okH, uint256 hype,) = guard.check(A.WHYPE);
            assertTrue(okH);
            assertGe(px * 1e18 / hype, A.KHYPE_RATIO_LO);
            assertLe(px * 1e18 / hype, A.KHYPE_RATIO_HI + 1e15);
        }
    }

    function test_adapters_neverRevert_onLiveRegistries() public view {
        ITagAdapter.TagState memory s = binding.adapterOf(keccak256("ely")).resolve(keccak256(bytes("bona")));
        if (s.active) assertTrue(s.owner != address(0));
        s = binding.adapterOf(keccak256("hl-shadow")).resolve(keccak256("aliquot-test-never-registered"));
        assertFalse(s.materialized);
        assertEq(s.freshness, type(uint64).max);
    }

    function test_router_fastPath_realUsdc() public {
        address payer = makeAddr("payer");
        address alice = makeAddr("alice");
        deal(A.USDC, payer, 25e6);
        vm.startPrank(payer);
        IERC20(A.USDC).approve(address(router), 25e6);
        ITagRouter.PayParams memory p;
        p.expectedDestination = alice;
        p.tokenIn = A.USDC;
        p.amountIn = 25e6;
        p.deadline = uint64(block.timestamp + 60);
        router.pay(p);
        vm.stopPrank();
        assertEq(IERC20(A.USDC).balanceOf(alice), 25e6);
        assertEq(IERC20(A.USDC).balanceOf(address(router)), 0);
    }

    function test_router_nativeHype_safeSettleLadder() public {
        address payer = makeAddr("payer");
        address alice = makeAddr("alice");
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](2);
        legs[0] = IMixRegistry.Leg(A.USDC, 5_000, 0, false);
        legs[1] = IMixRegistry.Leg(A.WHYPE, 5_000, 0, true);
        vm.prank(alice);
        mixes.setMix(legs);
        vm.deal(payer, 2 ether);
        ITagRouter.PayParams memory p;
        p.expectedDestination = alice;
        p.tokenIn = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
        p.amountIn = 2 ether;
        p.deadline = uint64(block.timestamp + 60);
        p.steps = new ITagRouter.SwapStep[](1);
        p.steps[0].assetOut = A.USDC; // declined by the quote service: no venue call
        vm.prank(payer);
        router.pay{value: 2 ether}(p);
        // WHYPE leg delivered as native HYPE; the USDC leg could not convert and passed through as WHYPE
        assertEq(alice.balance, 1 ether);
        assertEq(IERC20(A.WHYPE).balanceOf(alice), 1 ether);
        assertEq(IERC20(A.WHYPE).balanceOf(address(router)), 0);
        assertEq(address(router).balance, 0);
    }
}
