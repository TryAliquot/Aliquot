// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {TickMath} from "../../src/lib/TickMath.sol";
import {TwapLib} from "../../src/lib/TwapLib.sol";

contract LibHarness {
    function sqrtAt(int24 t) external pure returns (uint160) {
        return TickMath.getSqrtRatioAtTick(t);
    }

    function meanTick(int56 a, int56 b, uint32 w) external pure returns (int24) {
        return TwapLib.meanTick(a, b, w);
    }
}

contract LibsTest is Test {
    LibHarness internal h = new LibHarness();

    function test_tickMath_referencePoints() public view {
        assertEq(h.sqrtAt(0), 79228162514264337593543950336); // 2^96
        assertEq(h.sqrtAt(TickMath.MIN_TICK), 4295128739);
        assertEq(h.sqrtAt(TickMath.MAX_TICK), 1461446703485210103287273052203988822378723970342);
    }

    function test_tickMath_outOfRange() public {
        vm.expectRevert(abi.encodeWithSelector(TickMath.TickOutOfRange.selector, TickMath.MAX_TICK + 1));
        h.sqrtAt(TickMath.MAX_TICK + 1);
        vm.expectRevert(abi.encodeWithSelector(TickMath.TickOutOfRange.selector, TickMath.MIN_TICK - 1));
        h.sqrtAt(TickMath.MIN_TICK - 1);
    }

    function testFuzz_tickMath_monotonic(int24 t) public view {
        t = int24(bound(t, TickMath.MIN_TICK, TickMath.MAX_TICK - 1));
        assertLt(h.sqrtAt(t), h.sqrtAt(t + 1));
    }

    function test_meanTick_floorsTowardNegative() public view {
        // (0 - (-7)) ... cumulative diff -7 over 2s = -3.5 -> -4
        assertEq(h.meanTick(0, -7, 2), -4);
        assertEq(h.meanTick(0, 7, 2), 3);
        assertEq(h.meanTick(0, -8, 2), -4);
    }

    function test_priceFromTick_hypeUsdc() public pure {
        // USDC token0 (6dp), WHYPE token1 (18dp), $25: asset is token1
        uint256 px = TwapLib.priceX18FromTick(244133, false, 18, 6);
        assertApproxEqRel(px, 25e18, 0.001e18);
        // same pool read from the other side: USDC priced in WHYPE
        uint256 inv = TwapLib.priceX18FromTick(244133, true, 6, 18);
        assertApproxEqRel(inv, 0.04e18, 0.001e18);
    }

    function testFuzz_withinBand_symmetricDefinition(uint128 a, uint128 ref, uint16 bps) public pure {
        bool got = TwapLib.withinBand(a, ref, bps);
        uint256 diff = a > ref ? uint256(a) - ref : uint256(ref) - a;
        assertEq(got, diff * 10_000 <= uint256(ref) * bps);
    }

    function testFuzz_valueUsdc(uint128 amount, uint128 px) public pure {
        assertEq(TwapLib.valueUsdc(amount, px, 18), (uint256(amount) * px) / 1e30);
        assertEq(TwapLib.valueUsdc(amount, 1e18, 6), amount);
    }
}
