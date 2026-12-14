// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {AssetAllowlist} from "../src/AssetAllowlist.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MixRegistry} from "../src/MixRegistry.sol";
import {TagBinding} from "../src/TagBinding.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {TagRouter} from "../src/TagRouter.sol";
import {NativeTagAdapter} from "../src/adapters/NativeTagAdapter.sol";
import {ShadowTagAdapter} from "../src/adapters/ShadowTagAdapter.sol";
import {IPriceGuard} from "../src/interfaces/IPriceGuard.sol";
import {ITagAdapter} from "../src/interfaces/ITagAdapter.sol";
import {IMixRegistry} from "../src/interfaces/IMixRegistry.sol";
import {ITagRouter} from "../src/interfaces/ITagRouter.sol";
import {IShadowRegistry} from "../src/interfaces/external/IExternal.sol";
import {TwapLib} from "../src/lib/TwapLib.sol";
import {
    MockERC20,
    MockWHYPE,
    MockPool,
    MockStateView,
    MockVenue,
    MockNativeRegistry,
    MockShadowRegistry,
    MockPermit2
} from "./mocks/Mocks.sol";

/// @notice Full Aliquot deployment on mocks. Prices: HYPE about $25, KNTQ about 0.02 HYPE.
abstract contract BaseTest is Test {
    int24 internal constant HYPE_TICK = 244133; // USDC (token0) / WHYPE (token1)
    int24 internal constant KNTQ_TICK = 39122; // WHYPE (token0) / KNTQ (token1)
    uint64 internal constant DELAY = 2 days;
    uint32 internal constant LEG_GAS = 600_000;
    bytes32 internal constant ELY = keccak256("ely");
    bytes32 internal constant HL = keccak256("hl-shadow");
    address internal constant NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;

    address internal gov = makeAddr("governor");
    address internal payer = makeAddr("payer");
    address internal alice = makeAddr("alice");

    MockERC20 internal usdc;
    MockWHYPE internal whype;
    MockERC20 internal kntq;
    MockPool internal hypeTwap;
    MockPool internal hypeAgree;
    MockPool internal kntqTwap;
    MockPool internal kntqAgree;
    MockStateView internal stateView;
    MockVenue internal venue;
    MockNativeRegistry internal nativeReg;
    MockShadowRegistry internal shadowReg;
    MockPermit2 internal permit2;

    AssetAllowlist internal allowlist;
    FeeVault internal feeVault;
    MixRegistry internal mixes;
    NativeTagAdapter internal nativeAdapter;
    ShadowTagAdapter internal shadowAdapter;
    TagBinding internal binding;
    PriceGuard internal guard;
    TagRouter internal router;

    function setUp() public virtual {
        vm.warp(1_765_000_000);
        usdc = new MockERC20("USD Coin", "USDC", 6);
        whype = new MockWHYPE();
        kntq = new MockERC20("Kinetiq", "KNTQ", 18);
        vm.deal(address(whype), 1_000_000 ether); // backs WHYPE minted by the mock venue

        hypeTwap = new MockPool(HYPE_TICK, false);
        hypeAgree = new MockPool(HYPE_TICK, true);
        kntqTwap = new MockPool(KNTQ_TICK, false);
        kntqAgree = new MockPool(KNTQ_TICK, true);
        stateView = new MockStateView();
        venue = new MockVenue();
        nativeReg = new MockNativeRegistry();
        shadowReg = new MockShadowRegistry();
        permit2 = new MockPermit2();

        allowlist = new AssetAllowlist(gov, address(usdc), address(whype), DELAY);
        feeVault = new FeeVault(gov, DELAY);
        mixes = new MixRegistry(address(allowlist));
        nativeAdapter = new NativeTagAdapter(address(nativeReg));
        shadowAdapter = new ShadowTagAdapter(address(shadowReg));
        binding = _deployBinding();
        guard = _deployGuard(1_250_000_000_000_000_000);
        router = new TagRouter(
            address(allowlist),
            address(guard),
            address(mixes),
            address(binding),
            address(feeVault),
            address(permit2),
            address(0),
            address(0),
            LEG_GAS
        );

        // KNTQ: propose, wait the delay, activate. Venue: swap() and execute().
        vm.startPrank(gov);
        bytes32 a = allowlist.proposeAsset(address(kntq), 2_500e6, 150, "KNTQ");
        bytes32 v1 = allowlist.proposeVenue(address(venue), MockVenue.swap.selector);
        bytes32 v2 = allowlist.proposeVenue(address(venue), MockVenue.execute.selector);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        allowlist.activate(a);
        allowlist.activate(v1);
        allowlist.activate(v2);

        _setFairRates();
    }

    function _deployBinding() internal returns (TagBinding) {
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = ELY;
        ids[1] = HL;
        ITagAdapter[] memory ads = new ITagAdapter[](2);
        ads[0] = nativeAdapter;
        ads[1] = shadowAdapter;
        uint64[] memory ages = new uint64[](2);
        return new TagBinding(gov, DELAY, ids, ads, ages);
    }

    function _deployGuard(uint256 hardCap) internal returns (PriceGuard) {
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = "HYPE";
        ids[1] = "KNTQ";
        IPriceGuard.Route[] memory rs = new IPriceGuard.Route[](2);
        rs[0] = IPriceGuard.Route({
            twapPool: address(hypeTwap),
            twapKind: IPriceGuard.PoolKind.ClSlot0Six,
            assetIsToken0: false,
            quoteAsset: address(usdc),
            agreePool: address(hypeAgree),
            agreeKind: IPriceGuard.PoolKind.ClSlot0Seven,
            agreeV4Id: bytes32(0),
            agreeAssetIsToken0: false,
            minTwapLiquidity: 1e18,
            ratioLoX18: 0,
            ratioHiX18: 0
        });
        rs[1] = IPriceGuard.Route({
            twapPool: address(kntqTwap),
            twapKind: IPriceGuard.PoolKind.ClSlot0Six,
            assetIsToken0: false,
            quoteAsset: address(whype),
            agreePool: address(kntqAgree),
            agreeKind: IPriceGuard.PoolKind.ClSlot0Seven,
            agreeV4Id: bytes32(0),
            agreeAssetIsToken0: false,
            minTwapLiquidity: 1e18,
            ratioLoX18: 0,
            ratioHiX18: 0
        });
        return new PriceGuard(address(allowlist), gov, address(stateView), 120, 50, ids, rs, hardCap);
    }

    // ------------------------------------------------------------------ price helpers

    function _px(address asset) internal view returns (uint256 p) {
        bool ok;
        (ok, p,) = guard.check(asset);
        require(ok, "guard not ok in fixture");
    }

    function _dec(address asset) internal view returns (uint8) {
        return allowlist.info(asset).decimals;
    }

    /// @dev Venue pays exactly the reference value: out = in * pIn * 10^dOut / (pOut * 10^dIn).
    function _setRate(address tin, address tout) internal {
        uint256 n = _px(tin) * 10 ** _dec(tout);
        uint256 d = _px(tout) * 10 ** _dec(tin);
        venue.setRate(tin, tout, n, d);
    }

    function _setFairRates() internal {
        address[3] memory xs = [address(usdc), address(whype), address(kntq)];
        for (uint256 i; i < 3; ++i) {
            for (uint256 j; j < 3; ++j) {
                if (i != j) _setRate(xs[i], xs[j]);
            }
        }
    }

    // ------------------------------------------------------------------ mix and step helpers

    function _leg(address asset, uint16 bps) internal pure returns (IMixRegistry.Leg memory) {
        return IMixRegistry.Leg({asset: asset, bps: bps, maxSlippageBps: 0, deliverNative: false});
    }

    function _setMix(address wallet, IMixRegistry.Leg[] memory legs) internal {
        vm.prank(wallet);
        mixes.setMix(legs);
    }

    function _mix3(address wallet) internal {
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](3);
        legs[0] = _leg(address(usdc), 5000);
        legs[1] = _leg(address(whype), 3000);
        legs[2] = _leg(address(kntq), 2000);
        _setMix(wallet, legs);
    }

    function _step(address tin, address tout, uint256 amountIn, uint256 minOut)
        internal
        view
        returns (ITagRouter.SwapStep memory)
    {
        return ITagRouter.SwapStep({
            target: address(venue),
            data: abi.encodeCall(MockVenue.swap, (tin, tout, amountIn)),
            assetOut: tout,
            amountIn: amountIn,
            minOut: minOut,
            gasBudget: LEG_GAS
        });
    }

    function _noStep() internal pure returns (ITagRouter.SwapStep memory s) {}

    function _params(address to, address tokenIn, uint256 amountIn)
        internal
        view
        returns (ITagRouter.PayParams memory p)
    {
        p.expectedDestination = to;
        p.tokenIn = tokenIn;
        p.amountIn = amountIn;
        p.deadline = uint64(block.timestamp + 60);
    }

    function _fund(address who, address token, uint256 amount) internal {
        if (token == NATIVE) {
            vm.deal(who, amount);
            return;
        }
        MockERC20(token).mint(who, amount);
        vm.prank(who);
        MockERC20(token).approve(address(router), type(uint256).max);
    }

    function _assertRouterEmpty() internal view {
        assertEq(usdc.balanceOf(address(router)), 0, "router USDC");
        assertEq(whype.balanceOf(address(router)), 0, "router WHYPE");
        assertEq(kntq.balanceOf(address(router)), 0, "router KNTQ");
        assertEq(address(router).balance, 0, "router HYPE");
        assertEq(usdc.allowance(address(router), address(venue)), 0, "allowance USDC");
        assertEq(whype.allowance(address(router), address(venue)), 0, "allowance WHYPE");
        assertEq(kntq.allowance(address(router), address(venue)), 0, "allowance KNTQ");
    }

    function _bindNative(string memory label, address owner, address dest) internal returns (bytes32 node) {
        node = keccak256(bytes(label));
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 365 days));
        vm.prank(owner);
        binding.bind(ELY, node, dest);
    }

    function _shadow(address owner, uint64 expiry, uint64 seq) internal view returns (IShadowRegistry.Shadow memory) {
        return IShadowRegistry.Shadow({
            canonicalOwner: owner,
            lastSyncSeq: seq,
            exists: true,
            expiry: expiry,
            sourceBlock: 1,
            sourceTimestamp: uint64(block.timestamp - 10)
        });
    }
}
