// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "../Base.t.sol";
import {AssetAllowlist} from "../../src/AssetAllowlist.sol";
import {IAssetAllowlist} from "../../src/interfaces/IAssetAllowlist.sol";
import {MockERC20, MockVenue} from "../mocks/Mocks.sol";

contract AssetAllowlistTest is BaseTest {
    MockERC20 internal lookalike;

    function setUp() public override {
        super.setUp();
        lookalike = new MockERC20("Wrapped HYPE", "WHYPE", 18);
    }

    function test_constructor_coreAssetsActive() public view {
        assertTrue(allowlist.isActive(address(usdc)));
        assertTrue(allowlist.isActive(address(whype)));
        IAssetAllowlist.AssetInfo memory u = allowlist.info(address(usdc));
        assertEq(u.decimals, 6);
        assertEq(u.maxLegUsdc, type(uint128).max);
        assertEq(u.priceRoute, bytes32("USDC"));
        IAssetAllowlist.AssetInfo memory w = allowlist.info(address(whype));
        assertEq(w.decimals, 18);
        assertEq(w.defaultMaxSlippageBps, 50);
        assertEq(allowlist.GOVERNOR(), gov);
        assertEq(allowlist.ADD_DELAY(), DELAY);
        assertEq(allowlist.activeAssets().length, 3);
    }

    function test_constructor_rejectsBadArgs() public {
        vm.expectRevert(IAssetAllowlist.ZeroAddress.selector);
        new AssetAllowlist(address(0), address(usdc), address(whype), DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotAContract.selector, address(0xbeef)));
        new AssetAllowlist(gov, address(0xbeef), address(whype), DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotAContract.selector, address(0xbeef)));
        new AssetAllowlist(gov, address(usdc), address(0xbeef), DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.BadDelay.selector, uint64(1 hours)));
        new AssetAllowlist(gov, address(usdc), address(whype), 1 hours);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.BadDelay.selector, uint64(31 days)));
        new AssetAllowlist(gov, address(usdc), address(whype), 31 days);
    }

    function test_lookalike_notActiveBeforeDelay_andRemovableSameBlock() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(address(lookalike), 1_000e6, 50, "HYPE");
        assertFalse(allowlist.isActive(address(lookalike)));
        assertEq(uint8(allowlist.info(address(lookalike)).status), uint8(IAssetAllowlist.Status.Pending));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.TooEarly.selector, uint64(block.timestamp + DELAY)));
        allowlist.activate(id);
        vm.prank(gov);
        allowlist.removeAsset(address(lookalike));
        assertEq(uint8(allowlist.info(address(lookalike)).status), uint8(IAssetAllowlist.Status.Removed));
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(lookalike)));
        allowlist.activate(id);
    }

    function test_removedAssetInactiveInSameBlock_andReproposalWaitsAgain() public {
        assertTrue(allowlist.isActive(address(kntq)));
        vm.prank(gov);
        allowlist.removeAsset(address(kntq));
        assertFalse(allowlist.isActive(address(kntq)));
        assertEq(allowlist.activeAssets().length, 2);
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(address(kntq), 2_500e6, 150, "KNTQ");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.TooEarly.selector, uint64(block.timestamp + DELAY)));
        allowlist.activate(id);
        vm.warp(block.timestamp + DELAY);
        allowlist.activate(id);
        assertTrue(allowlist.isActive(address(kntq)));
    }

    function test_coreAssetsCannotBeRemoved() public {
        vm.startPrank(gov);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.CoreAsset.selector, address(usdc)));
        allowlist.removeAsset(address(usdc));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.CoreAsset.selector, address(whype)));
        allowlist.removeAsset(address(whype));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(lookalike)));
        allowlist.removeAsset(address(lookalike));
        vm.stopPrank();
    }

    function test_activateTwice_reverts_ProposalDone() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(address(lookalike), 1_000e6, 50, "HYPE");
        vm.warp(block.timestamp + DELAY);
        allowlist.activate(id);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.ProposalDone.selector, id));
        allowlist.activate(id);
    }

    function test_activate_unknownAndExpired() public {
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.UnknownProposal.selector, bytes32(uint256(1))));
        allowlist.activate(bytes32(uint256(1)));
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(address(lookalike), 1_000e6, 50, "HYPE");
        vm.warp(block.timestamp + DELAY + allowlist.PROPOSAL_TTL() + 1);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.ProposalExpired.selector, id));
        allowlist.activate(id);
    }

    function test_proposeAsset_validation() public {
        vm.startPrank(gov);
        vm.expectRevert(IAssetAllowlist.ZeroAddress.selector);
        allowlist.proposeAsset(address(0), 1, 50, "X");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotAContract.selector, address(0xbeef)));
        allowlist.proposeAsset(address(0xbeef), 1, 50, "X");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.AlreadyListed.selector, address(kntq)));
        allowlist.proposeAsset(address(kntq), 1, 50, "X");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.BadSlippage.selector, uint16(9)));
        allowlist.proposeAsset(address(lookalike), 1, 9, "X");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.BadSlippage.selector, uint16(301)));
        allowlist.proposeAsset(address(lookalike), 1, 301, "X");
        allowlist.proposeAsset(address(lookalike), 1, 50, "X");
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.AlreadyListed.selector, address(lookalike)));
        allowlist.proposeAsset(address(lookalike), 1, 50, "X");
        vm.stopPrank();
    }

    function test_proposalOf_recordsKindAndTime() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeAsset(address(lookalike), 1_000e6, 50, "HYPE");
        (uint8 kind, uint64 activeAt, bool done) = allowlist.proposalOf(id);
        assertEq(kind, 1);
        assertEq(activeAt, block.timestamp + DELAY);
        assertFalse(done);
        bytes32 expected = keccak256(
            abi.encode(uint8(1), address(lookalike), bytes4(0), uint128(1_000e6), uint16(50), bytes32("HYPE"), activeAt)
        );
        assertEq(id, expected, "proposalId formula");
    }

    function test_legCap_lowerAtOnce_raiseWaits() public {
        vm.startPrank(gov);
        allowlist.lowerLegCap(address(kntq), 1_000e6);
        assertEq(allowlist.info(address(kntq)).maxLegUsdc, 1_000e6);
        vm.expectRevert(IAssetAllowlist.NotALowering.selector);
        allowlist.lowerLegCap(address(kntq), 1_000e6);
        vm.expectRevert(IAssetAllowlist.NotARaise.selector);
        allowlist.proposeLegCapRaise(address(kntq), 1_000e6);
        bytes32 id = allowlist.proposeLegCapRaise(address(kntq), 5_000e6);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(lookalike)));
        allowlist.lowerLegCap(address(lookalike), 1);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(lookalike)));
        allowlist.proposeLegCapRaise(address(lookalike), 1);
        vm.stopPrank();
        assertEq(allowlist.info(address(kntq)).maxLegUsdc, 1_000e6);
        vm.warp(block.timestamp + DELAY);
        allowlist.activate(id);
        assertEq(allowlist.info(address(kntq)).maxLegUsdc, 5_000e6);
    }

    function test_capRaise_onRemovedAsset_reverts() public {
        vm.prank(gov);
        bytes32 id = allowlist.proposeLegCapRaise(address(kntq), 5_000e6);
        vm.prank(gov);
        allowlist.removeAsset(address(kntq));
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(kntq)));
        allowlist.activate(id);
    }

    function test_venue_matchedOnTargetAndSelector() public {
        assertTrue(allowlist.isVenue(address(venue), MockVenue.swap.selector));
        assertFalse(allowlist.isVenue(address(venue), bytes4(0x12345678)));
        assertFalse(allowlist.isVenue(address(usdc), MockVenue.swap.selector));
        vm.startPrank(gov);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.AlreadyListed.selector, address(venue)));
        allowlist.proposeVenue(address(venue), MockVenue.swap.selector);
        vm.expectRevert(IAssetAllowlist.ZeroAddress.selector);
        allowlist.proposeVenue(address(0), bytes4(0x12345678));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotAContract.selector, address(0xbeef)));
        allowlist.proposeVenue(address(0xbeef), bytes4(0x12345678));
        allowlist.removeVenue(address(venue), MockVenue.swap.selector);
        assertFalse(allowlist.isVenue(address(venue), MockVenue.swap.selector));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.NotListed.selector, address(venue)));
        allowlist.removeVenue(address(venue), MockVenue.swap.selector);
        vm.stopPrank();
    }

    function test_cancelProposal() public {
        vm.startPrank(gov);
        bytes32 id = allowlist.proposeAsset(address(lookalike), 1_000e6, 50, "HYPE");
        allowlist.cancelProposal(id);
        assertEq(uint8(allowlist.info(address(lookalike)).status), uint8(IAssetAllowlist.Status.None));
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.ProposalDone.selector, id));
        allowlist.cancelProposal(id);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.UnknownProposal.selector, bytes32(uint256(7))));
        allowlist.cancelProposal(bytes32(uint256(7)));
        bytes32 v = allowlist.proposeVenue(address(usdc), bytes4(0x11111111));
        allowlist.cancelProposal(v);
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(IAssetAllowlist.ProposalDone.selector, id));
        allowlist.activate(id);
        assertFalse(allowlist.isVenue(address(usdc), bytes4(0x11111111)));
    }

    function test_conversionsOffSwitch() public {
        vm.prank(gov);
        allowlist.setConversionsOff(true);
        assertTrue(allowlist.conversionsOff());
        vm.prank(gov);
        allowlist.setConversionsOff(false);
        assertFalse(allowlist.conversionsOff());
    }

    function testFuzz_nonGovernorCannotAct(address caller) public {
        vm.assume(caller != gov);
        vm.startPrank(caller);
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.proposeAsset(address(lookalike), 1, 50, "X");
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.removeAsset(address(kntq));
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.lowerLegCap(address(kntq), 1);
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.proposeLegCapRaise(address(kntq), type(uint128).max);
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.proposeVenue(address(usdc), bytes4(0x11111111));
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.removeVenue(address(venue), MockVenue.swap.selector);
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.cancelProposal(bytes32(0));
        vm.expectRevert(IAssetAllowlist.NotGovernor.selector);
        allowlist.setConversionsOff(true);
        vm.stopPrank();
    }
}
