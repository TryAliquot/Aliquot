// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "../Base.t.sol";
import {FeeVault} from "../../src/FeeVault.sol";
import {IFeeVault} from "../../src/interfaces/IFeeVault.sol";
import {MockStake, RevertingStake} from "../mocks/Mocks.sol";

contract FeeVaultTest is BaseTest {
    address internal work = makeAddr("work");
    address internal treasury = makeAddr("treasury");
    address internal bonded = makeAddr("bonded");
    address internal burn = makeAddr("burn");

    function _sinks() internal {
        vm.prank(gov);
        feeVault.setSinksOnce(work, treasury, bonded, burn);
    }

    function test_constants() public view {
        assertEq(feeVault.MAX_FEE_BPS(), 50);
        assertEq(
            uint256(feeVault.SPLIT_WORK_BPS()) + feeVault.SPLIT_TREASURY_BPS() + feeVault.SPLIT_BONDED_BPS()
                + feeVault.SPLIT_BURN_BPS(),
            10_000
        );
        assertEq(feeVault.feeBps(), 0);
        assertEq(feeVault.GOVERNOR(), gov);
        assertEq(feeVault.ADD_DELAY(), DELAY);
    }

    function test_constructor_rejects() public {
        vm.expectRevert(IFeeVault.ZeroAddress.selector);
        new FeeVault(address(0), DELAY);
        vm.expectRevert(abi.encodeWithSelector(IFeeVault.BadDelay.selector, uint64(0)));
        new FeeVault(gov, 0);
    }

    function test_setFeeBps_aboveMax_reverts() public {
        _sinks();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(IFeeVault.FeeTooHigh.selector, uint16(51)));
        feeVault.setFeeBps(51);
    }

    function test_setFeeBps_beforeSinks_reverts() public {
        vm.prank(gov);
        vm.expectRevert(IFeeVault.SinksNotSet.selector);
        feeVault.setFeeBps(25);
    }

    function test_raiseWaits_lowerImmediate() public {
        _sinks();
        vm.prank(gov);
        feeVault.setFeeBps(25);
        assertEq(feeVault.feeBps(), 0);
        (uint16 bps, uint64 at) = feeVault.pendingFee();
        assertEq(bps, 25);
        assertEq(at, block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(IFeeVault.TooEarly.selector, at));
        feeVault.applyFeeBps();
        vm.warp(at);
        feeVault.applyFeeBps();
        assertEq(feeVault.feeBps(), 25);
        vm.expectRevert(IFeeVault.NothingPending.selector);
        feeVault.applyFeeBps();
        vm.prank(gov);
        feeVault.setFeeBps(10);
        assertEq(feeVault.feeBps(), 10);
    }

    function test_pendingRaise_expires() public {
        _sinks();
        vm.prank(gov);
        feeVault.setFeeBps(25);
        (, uint64 at) = feeVault.pendingFee();
        vm.warp(uint256(at) + feeVault.PENDING_TTL() + 1);
        vm.expectRevert(abi.encodeWithSelector(IFeeVault.PendingExpired.selector, at + feeVault.PENDING_TTL()));
        feeVault.applyFeeBps();
    }

    function test_lowerCancelsPendingRaise() public {
        _sinks();
        vm.startPrank(gov);
        feeVault.setFeeBps(25);
        feeVault.setFeeBps(0);
        vm.stopPrank();
        (uint16 bps, uint64 at) = feeVault.pendingFee();
        assertEq(bps, 0);
        assertEq(at, 0);
    }

    function test_sinksAndStake_onlyOnce() public {
        _sinks();
        vm.startPrank(gov);
        vm.expectRevert(IFeeVault.AlreadySet.selector);
        feeVault.setSinksOnce(work, treasury, bonded, burn);
        vm.expectRevert(IFeeVault.ZeroAddress.selector);
        feeVault.setStakeOnce(address(0));
        MockStake s = new MockStake();
        feeVault.setStakeOnce(address(s));
        vm.expectRevert(IFeeVault.AlreadySet.selector);
        feeVault.setStakeOnce(address(s));
        vm.stopPrank();
        (address w, address t, address b, address u) = feeVault.sinks();
        assertEq(w, work);
        assertEq(t, treasury);
        assertEq(b, bonded);
        assertEq(u, burn);
        assertEq(feeVault.stake(), address(s));
    }

    function test_setSinks_zero_reverts() public {
        vm.prank(gov);
        vm.expectRevert(IFeeVault.ZeroAddress.selector);
        feeVault.setSinksOnce(work, address(0), bonded, burn);
    }

    function test_route_requiresSinksAndBalance() public {
        vm.expectRevert(IFeeVault.SinksNotSet.selector);
        feeVault.route(address(usdc));
        _sinks();
        vm.expectRevert(IFeeVault.NothingToRoute.selector);
        feeVault.route(address(usdc));
    }

    function testFuzz_route_sumsExactly(uint256 amount) public {
        amount = bound(amount, 1, type(uint128).max);
        _sinks();
        usdc.mint(address(feeVault), amount);
        feeVault.route(address(usdc));
        uint256 t = usdc.balanceOf(treasury);
        uint256 b = usdc.balanceOf(bonded);
        uint256 u = usdc.balanceOf(burn);
        uint256 w = usdc.balanceOf(work);
        assertEq(w + t + b + u, amount, "sum");
        assertEq(t, (amount * 1000) / 10_000);
        assertEq(b, (amount * 500) / 10_000);
        assertEq(u, (amount * 500) / 10_000);
        assertEq(usdc.balanceOf(address(feeVault)), 0);
    }

    function testFuzz_feeBpsFor_neverAboveFee(uint16 fee, uint8 tier, address who) public {
        fee = uint16(bound(fee, 0, 50));
        _sinks();
        MockStake s = new MockStake();
        s.set(who, tier);
        vm.startPrank(gov);
        feeVault.setStakeOnce(address(s));
        feeVault.setFeeBps(fee);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        if (fee != 0) feeVault.applyFeeBps();
        uint16 got = feeVault.feeBpsFor(who);
        assertLe(got, feeVault.feeBps());
        if (tier == 0) assertEq(got, fee);
        else assertEq(got, uint16((uint256(fee) * 6000) / 10_000));
    }

    function test_tierOf_defaultsToZero() public {
        assertEq(feeVault.tierOf(alice), 0);
        RevertingStake r = new RevertingStake();
        vm.prank(gov);
        feeVault.setStakeOnce(address(r));
        assertEq(feeVault.tierOf(alice), 0, "a reverting stake read is tier 0");
    }

    function testFuzz_nonGovernor(address caller) public {
        vm.assume(caller != gov);
        vm.startPrank(caller);
        vm.expectRevert(IFeeVault.NotGovernor.selector);
        feeVault.setFeeBps(1);
        vm.expectRevert(IFeeVault.NotGovernor.selector);
        feeVault.setSinksOnce(work, treasury, bonded, burn);
        vm.expectRevert(IFeeVault.NotGovernor.selector);
        feeVault.setStakeOnce(address(1));
        vm.stopPrank();
    }
}
