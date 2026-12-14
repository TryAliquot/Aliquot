// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "../Base.t.sol";
import {TagBinding} from "../../src/TagBinding.sol";
import {ITagBinding} from "../../src/interfaces/ITagBinding.sol";
import {ITagAdapter} from "../../src/interfaces/ITagAdapter.sol";
import {NativeTagAdapter} from "../../src/adapters/NativeTagAdapter.sol";
import {ShadowTagAdapter} from "../../src/adapters/ShadowTagAdapter.sol";
import {IShadowRegistry} from "../../src/interfaces/external/IExternal.sol";
import {MockShadowRegistry, Mock1271Wallet} from "../mocks/Mocks.sol";

contract TagBindingTest is BaseTest {
    uint256 internal ownerKey = 0xB0B;
    address internal owner;
    address internal dest = makeAddr("dest");

    function setUp() public override {
        super.setUp();
        owner = vm.addr(ownerKey);
    }

    function _sigBind(bytes32 id, bytes32 node, address d, uint256 nonce, uint256 deadline, uint256 key)
        internal
        view
        returns (bytes memory)
    {
        bytes32 sh = keccak256(abi.encode(binding.BIND_TYPEHASH(), id, node, d, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", binding.DOMAIN_SEPARATOR(), sh));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    // ------------------------------------------------------------------ native adapter

    function test_native_liveName_bindAndResolve() public {
        bytes32 node = _bindNative("bona", owner, dest);
        (address d, address o) = binding.resolveDestination(ELY, node);
        assertEq(d, dest);
        assertEq(o, owner);
        ITagBinding.Binding memory b = binding.bindingOf(keccak256(abi.encode(ELY, node)));
        assertEq(b.binder, owner);
        assertEq(b.boundAt, block.timestamp);
    }

    function test_native_adapterStates() public {
        bytes32 node = keccak256("x");
        ITagAdapter.TagState memory s = nativeAdapter.resolve(node);
        assertFalse(s.materialized, "never registered");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp - 1));
        s = nativeAdapter.resolve(node);
        assertTrue(s.materialized);
        assertFalse(s.active, "expired / in grace");
        assertEq(s.owner, address(0));
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10));
        s = nativeAdapter.resolve(node);
        assertTrue(s.active);
        assertEq(s.owner, owner);
        assertEq(s.freshness, 0);
        assertEq(nativeAdapter.registryId(), ELY);
        assertEq(nativeAdapter.registry(), address(nativeReg));
        vm.expectRevert(abi.encodeWithSelector(NativeTagAdapter.RegistryNotAContract.selector, address(0xdead)));
        new NativeTagAdapter(address(0xdead));
        vm.expectRevert(abi.encodeWithSelector(ShadowTagAdapter.RegistryNotAContract.selector, address(0xdead)));
        new ShadowTagAdapter(address(0xdead));
        vm.etch(address(nativeReg), hex"fe"); // registry starts reverting on every call
        s = nativeAdapter.resolve(node);
        assertFalse(s.materialized, "broken registry: empty state, no revert");
    }

    function test_expiredOrUnregistered_reverts() public {
        bytes32 node = keccak256("never");
        vm.expectRevert(ITagBinding.TagNotActive.selector);
        binding.resolveDestination(ELY, node);
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10));
        vm.prank(owner);
        binding.bind(ELY, node, dest);
        vm.warp(block.timestamp + 11);
        vm.expectRevert(ITagBinding.TagNotActive.selector);
        binding.resolveDestination(ELY, node);
    }

    function test_unbound_reverts_NotBound() public {
        bytes32 node = keccak256("free");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10));
        vm.expectRevert(ITagBinding.NotBound.selector);
        binding.resolveDestination(ELY, node);
    }

    function test_ownerChange_oldBindingReverts_newOwnerCanBind() public {
        bytes32 node = _bindNative("bona", owner, dest);
        nativeReg.set(uint256(node), alice, uint64(block.timestamp + 365 days));
        vm.expectRevert(ITagBinding.BinderNoLongerOwner.selector);
        binding.resolveDestination(ELY, node);
        vm.prank(alice);
        binding.bind(ELY, node, alice);
        (address d,) = binding.resolveDestination(ELY, node);
        assertEq(d, alice);
    }

    function test_nonOwnerCannotBind_andZeroDest() public {
        bytes32 node = keccak256("bona");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10));
        vm.prank(alice);
        vm.expectRevert(ITagBinding.NotLiveOwner.selector);
        binding.bind(ELY, node, alice);
        vm.prank(owner);
        vm.expectRevert(ITagBinding.ZeroDestination.selector);
        binding.bind(ELY, node, address(0));
    }

    function test_unknownAndDisabledRegistry() public {
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.UnknownRegistry.selector, bytes32("nope")));
        binding.resolveDestination("nope", bytes32(0));
        bytes32 node = _bindNative("bona", owner, dest);
        vm.prank(gov);
        binding.disableRegistry(ELY);
        assertFalse(binding.isEnabled(ELY));
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.RegistryIsDisabled.selector, ELY));
        binding.resolveDestination(ELY, node);
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.RegistryIsDisabled.selector, ELY));
        binding.disableRegistry(ELY);
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.UnknownRegistry.selector, bytes32("nope")));
        binding.disableRegistry("nope");
    }

    function test_existingIdCannotBeRepointed() public {
        NativeTagAdapter other = new NativeTagAdapter(address(nativeReg));
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.RegistryIdTaken.selector, ELY));
        binding.proposeAdapter(ELY, other, 0);
        vm.prank(gov);
        binding.disableRegistry(ELY);
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.RegistryIdTaken.selector, ELY));
        binding.proposeAdapter(ELY, other, 0);
    }

    function test_proposeAndActivateAdapter() public {
        AltAdapter alt = new AltAdapter(address(shadowReg));
        bytes32 id = alt.registryId();
        vm.prank(gov);
        binding.proposeAdapter(id, alt, 3600);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.UnknownRegistry.selector, id));
        binding.resolveDestination(id, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.TooEarly.selector, uint64(block.timestamp + DELAY)));
        binding.activateAdapter(id);
        vm.warp(block.timestamp + DELAY);
        binding.activateAdapter(id);
        assertTrue(binding.isEnabled(id));
        assertEq(address(binding.adapterOf(id)), address(alt));
        assertEq(binding.maxShadowAge(id), 3600);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.UnknownRegistry.selector, id));
        binding.activateAdapter(id);
    }

    function test_adapterProposal_expires_andMismatch() public {
        AltAdapter alt = new AltAdapter(address(shadowReg));
        bytes32 id = alt.registryId();
        vm.prank(gov);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.AdapterIdMismatch.selector, bytes32("wrong"), id));
        binding.proposeAdapter("wrong", alt, 0);
        vm.prank(gov);
        binding.proposeAdapter(id, alt, 0);
        vm.warp(block.timestamp + DELAY + 7 days + 1);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.ProposalExpired.selector, id));
        binding.activateAdapter(id);
        vm.prank(gov);
        binding.disableRegistry(id);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.RegistryIsDisabled.selector, id));
        binding.activateAdapter(id);
    }

    function test_constructor_validation() public {
        bytes32[] memory ids = new bytes32[](1);
        ITagAdapter[] memory ads = new ITagAdapter[](0);
        uint64[] memory ages = new uint64[](1);
        vm.expectRevert(ITagBinding.LengthMismatch.selector);
        new TagBinding(gov, DELAY, ids, ads, ages);
        vm.expectRevert(ITagBinding.ZeroAddress.selector);
        new TagBinding(address(0), DELAY, ids, ads, ages);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.BadDelay.selector, uint64(0)));
        new TagBinding(gov, 0, ids, ads, ages);
    }

    function testFuzz_nonGovernor(address caller) public {
        vm.assume(caller != gov);
        vm.startPrank(caller);
        vm.expectRevert(ITagBinding.NotGovernor.selector);
        binding.proposeAdapter("x", nativeAdapter, 0);
        vm.expectRevert(ITagBinding.NotGovernor.selector);
        binding.disableRegistry(ELY);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ signatures and unbind

    function test_bindBySig() public {
        bytes32 node = keccak256("bona");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10 days));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sigBind(ELY, node, dest, 0, deadline, ownerKey);
        binding.bindBySig(ELY, node, dest, 0, deadline, sig);
        (address d,) = binding.resolveDestination(ELY, node);
        assertEq(d, dest);
        assertEq(binding.nonces(owner), 1);
        vm.expectRevert(ITagBinding.BadNonce.selector);
        binding.bindBySig(ELY, node, dest, 0, deadline, sig);
    }

    function test_bindBySig_badSigner_expired_zero() public {
        bytes32 node = keccak256("bona");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10 days));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory bad = _sigBind(ELY, node, dest, 0, deadline, 0xBAD);
        vm.expectRevert(ITagBinding.BadSignature.selector);
        binding.bindBySig(ELY, node, dest, 0, deadline, bad);
        vm.expectRevert(ITagBinding.ZeroDestination.selector);
        binding.bindBySig(ELY, node, address(0), 0, deadline, bad);
        vm.warp(deadline + 1);
        vm.expectRevert(ITagBinding.Expired.selector);
        binding.bindBySig(ELY, node, dest, 0, deadline, bad);
    }

    function test_bindBySig_erc1271Owner() public {
        Mock1271Wallet w = new Mock1271Wallet(owner);
        bytes32 node = keccak256("safe");
        nativeReg.set(uint256(node), address(w), uint64(block.timestamp + 10 days));
        uint256 deadline = block.timestamp + 1 hours;
        binding.bindBySig(ELY, node, dest, 0, deadline, _sigBind(ELY, node, dest, 0, deadline, ownerKey));
        (address d,) = binding.resolveDestination(ELY, node);
        assertEq(d, dest);
    }

    /// @dev Regression: an EIP-7702 delegated EOA tag owner binds with its own ECDSA signature.
    function test_bindBySig_eip7702DelegatedOwner() public {
        vm.etch(owner, abi.encodePacked(hex"ef0100", address(0xdead)));
        bytes32 node = keccak256("delegated");
        nativeReg.set(uint256(node), owner, uint64(block.timestamp + 10 days));
        uint256 deadline = block.timestamp + 1 hours;
        binding.bindBySig(ELY, node, dest, 0, deadline, _sigBind(ELY, node, dest, 0, deadline, ownerKey));
        (address d,) = binding.resolveDestination(ELY, node);
        assertEq(d, dest);
    }

    function test_unbind_byBinder_andByNewOwner() public {
        bytes32 node = _bindNative("bona", owner, dest);
        vm.prank(alice);
        vm.expectRevert(ITagBinding.NotLiveOwner.selector);
        binding.unbind(ELY, node);
        vm.prank(owner);
        binding.unbind(ELY, node);
        vm.expectRevert(ITagBinding.NotBound.selector);
        binding.resolveDestination(ELY, node);
        vm.prank(owner);
        vm.expectRevert(ITagBinding.NotBound.selector);
        binding.unbind(ELY, node);

        node = _bindNative("bona", owner, dest);
        nativeReg.set(uint256(node), alice, uint64(block.timestamp + 365 days));
        vm.prank(alice);
        binding.unbind(ELY, node);
    }

    // ------------------------------------------------------------------ shadow adapter

    function test_shadow_liveName_bindAndResolve() public {
        bytes32 node = keccak256("alice.hl");
        shadowReg.set(uint256(node), _shadow(owner, uint64(block.timestamp + 30 days), 5));
        ITagAdapter.TagState memory s = shadowAdapter.resolve(node);
        assertTrue(s.active && s.materialized);
        assertEq(s.owner, owner);
        assertEq(s.freshness, 10);
        vm.prank(owner);
        binding.bind(HL, node, dest);
        (address d,) = binding.resolveDestination(HL, node);
        assertEq(d, dest);
    }

    function test_shadow_neverSynced_expired_absent() public {
        bytes32 node = keccak256("ghost.hl");
        ITagAdapter.TagState memory s = shadowAdapter.resolve(node);
        assertFalse(s.materialized);
        assertEq(s.freshness, type(uint64).max);
        vm.expectRevert(ITagBinding.TagNotActive.selector);
        binding.resolveDestination(HL, node);

        IShadowRegistry.Shadow memory sh = _shadow(owner, uint64(block.timestamp - 1), 3);
        shadowReg.set(uint256(node), sh);
        s = shadowAdapter.resolve(node);
        assertTrue(s.materialized);
        assertFalse(s.active);
        assertEq(s.owner, address(0));

        sh = _shadow(owner, uint64(block.timestamp + 10), 3);
        sh.exists = false;
        shadowReg.set(uint256(node), sh);
        assertFalse(shadowAdapter.resolve(node).active);

        shadowReg.setReverts(true);
        s = shadowAdapter.resolve(node);
        assertFalse(s.materialized, "revert: empty state");
        assertEq(s.freshness, type(uint64).max);
    }

    function test_shadow_futureSourceTimestamp_freshnessZero() public {
        bytes32 node = keccak256("f.hl");
        IShadowRegistry.Shadow memory sh = _shadow(owner, uint64(block.timestamp + 10), 1);
        sh.sourceTimestamp = uint64(block.timestamp + 5);
        shadowReg.set(uint256(node), sh);
        assertEq(shadowAdapter.resolve(node).freshness, 0);
    }

    function test_maxShadowAge_enforced() public {
        AltAdapter alt = new AltAdapter(address(shadowReg));
        bytes32 id = alt.registryId();
        vm.prank(gov);
        binding.proposeAdapter(id, alt, 5);
        vm.warp(block.timestamp + DELAY);
        binding.activateAdapter(id);
        bytes32 node = keccak256("old.hl");
        shadowReg.set(uint256(node), _shadow(owner, uint64(block.timestamp + 10 days), 1));
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ITagBinding.TagTooStale.selector, uint64(10)));
        binding.bind(id, node, dest);
    }
}

/// @notice A second shadow-backed adapter under its own id ("alt"), to exercise proposals.
contract AltAdapter is ITagAdapter {
    ShadowTagAdapter internal immutable inner;
    bytes32 public constant registryId = keccak256("alt");

    constructor(address r) {
        inner = new ShadowTagAdapter(r);
    }

    function registry() external view returns (address) {
        return inner.registry();
    }

    function resolve(bytes32 node) external view returns (TagState memory) {
        return inner.resolve(node);
    }
}
