// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BaseTest} from "../Base.t.sol";
import {IMixRegistry} from "../../src/interfaces/IMixRegistry.sol";
import {MixRegistry} from "../../src/MixRegistry.sol";
import {Mock1271Wallet, MockERC20} from "../mocks/Mocks.sol";

contract MixRegistryTest is BaseTest {
    uint256 internal signerKey = 0xA11CE;
    address internal signer;

    function setUp() public override {
        super.setUp();
        signer = vm.addr(signerKey);
    }

    function _legs2(uint16 a, uint16 b) internal view returns (IMixRegistry.Leg[] memory legs) {
        legs = new IMixRegistry.Leg[](2);
        legs[0] = _leg(address(usdc), a);
        legs[1] = _leg(address(whype), b);
    }

    function _digest(address wallet, IMixRegistry.Leg[] memory legs, uint256 nonce, uint256 deadline)
        internal
        view
        returns (bytes32)
    {
        bytes32[] memory hs = new bytes32[](legs.length);
        for (uint256 i; i < legs.length; ++i) {
            hs[i] = keccak256(
                abi.encode(
                    mixes.LEG_TYPEHASH(), legs[i].asset, legs[i].bps, legs[i].maxSlippageBps, legs[i].deliverNative
                )
            );
        }
        bytes32 structHash =
            keccak256(abi.encode(mixes.SETMIX_TYPEHASH(), wallet, keccak256(abi.encodePacked(hs)), nonce, deadline));
        return keccak256(abi.encodePacked("\x19\x01", mixes.DOMAIN_SEPARATOR(), structHash));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_constants() public view {
        assertEq(mixes.MIN_SLIPPAGE_BPS(), 10);
        assertEq(mixes.MAX_SLIPPAGE_BPS(), 300);
        assertEq(mixes.MAX_LEGS(), 8);
    }

    function test_default_is100Usdc() public view {
        (IMixRegistry.Leg[] memory legs, bool isDefault) = mixes.mixOf(alice);
        assertTrue(isDefault);
        assertEq(legs.length, 1);
        assertEq(legs[0].asset, address(usdc));
        assertEq(legs[0].bps, 10_000);
    }

    function test_setMix_andEvent() public {
        IMixRegistry.Leg[] memory legs = _legs2(6000, 4000);
        vm.expectEmit(true, false, false, true, address(mixes));
        emit IMixRegistry.MixSet(alice, keccak256(abi.encode(legs)), legs);
        _setMix(alice, legs);
        (IMixRegistry.Leg[] memory got, bool isDefault) = mixes.mixOf(alice);
        assertFalse(isDefault);
        assertEq(got.length, 2);
        assertEq(got[1].asset, address(whype));
        assertEq(got[1].bps, 4000);
    }

    function test_reverts_eachRule() public {
        IMixRegistry.Leg[] memory legs;
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.BadLegCount.selector, 0));
        mixes.setMix(new IMixRegistry.Leg[](0));
        legs = new IMixRegistry.Leg[](9);
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.BadLegCount.selector, 9));
        mixes.setMix(legs);

        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.BadSum.selector, 9999));
        mixes.setMix(_legs2(5000, 4999));

        vm.expectRevert(IMixRegistry.ZeroBps.selector);
        mixes.setMix(_legs2(10_000, 0));

        legs = _legs2(5000, 5000);
        legs[1].asset = address(usdc);
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.DuplicateAsset.selector, address(usdc)));
        mixes.setMix(legs);

        legs = _legs2(5000, 5000);
        legs[1].maxSlippageBps = 9;
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.BadSlippage.selector, uint16(9)));
        mixes.setMix(legs);
        legs[1].maxSlippageBps = 301;
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.BadSlippage.selector, uint16(301)));
        mixes.setMix(legs);

        legs = _legs2(5000, 5000);
        legs[0].deliverNative = true;
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.NativeFlagOnNonWhype.selector, address(usdc)));
        mixes.setMix(legs);
        vm.stopPrank();
    }

    function test_lookalike_assetNotActive() public {
        MockERC20 fake = new MockERC20("Wrapped HYPE", "WHYPE", 18);
        IMixRegistry.Leg[] memory legs = _legs2(5000, 5000);
        legs[1].asset = address(fake);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IMixRegistry.AssetNotActive.selector, address(fake)));
        mixes.setMix(legs);
    }

    function test_eightLegs_ok_andNativeFlagOnWhype() public {
        IMixRegistry.Leg[] memory legs = _legs2(5000, 5000);
        legs[1].deliverNative = true;
        legs[1].maxSlippageBps = 300;
        legs[0].maxSlippageBps = 10;
        _setMix(alice, legs);
        (IMixRegistry.Leg[] memory got,) = mixes.mixOf(alice);
        assertTrue(got[1].deliverNative);
    }

    function testFuzz_otherWalletCannotChangeMix(address caller) public {
        vm.assume(caller != alice);
        _setMix(alice, _legs2(6000, 4000));
        _setMix(caller, _legs2(1000, 9000));
        (IMixRegistry.Leg[] memory got,) = mixes.mixOf(alice);
        assertEq(got[0].bps, 6000, "alice's mix unchanged");
        vm.prank(caller);
        mixes.clearMix();
        (, bool isDefault) = mixes.mixOf(alice);
        assertFalse(isDefault);
    }

    function test_clearMix() public {
        _setMix(alice, _legs2(6000, 4000));
        vm.prank(alice);
        mixes.clearMix();
        (, bool isDefault) = mixes.mixOf(alice);
        assertTrue(isDefault);
    }

    function test_setMixBySig_eoa() public {
        IMixRegistry.Leg[] memory legs = _legs2(7000, 3000);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(signerKey, _digest(signer, legs, 0, deadline));
        mixes.setMixBySig(signer, legs, 0, deadline, sig);
        assertEq(mixes.nonces(signer), 1);
        (IMixRegistry.Leg[] memory got,) = mixes.mixOf(signer);
        assertEq(got[0].bps, 7000);

        vm.expectRevert(IMixRegistry.BadNonce.selector); // replay
        mixes.setMixBySig(signer, legs, 0, deadline, sig);
    }

    function test_setMixBySig_wrongSigner_expired_wrongNonce() public {
        IMixRegistry.Leg[] memory legs = _legs2(7000, 3000);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory bad = _sign(0xB0B, _digest(signer, legs, 0, deadline));
        vm.expectRevert(IMixRegistry.BadSignature.selector);
        mixes.setMixBySig(signer, legs, 0, deadline, bad);

        vm.expectRevert(IMixRegistry.BadNonce.selector);
        mixes.setMixBySig(signer, legs, 1, deadline, bad);

        vm.warp(deadline + 1);
        vm.expectRevert(IMixRegistry.Expired.selector);
        mixes.setMixBySig(signer, legs, 0, deadline, bad);
    }

    function test_setMixBySig_tamperedLegs_rejected() public {
        IMixRegistry.Leg[] memory legs = _legs2(7000, 3000);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(signerKey, _digest(signer, legs, 0, deadline));
        legs[0].bps = 3000;
        legs[1].bps = 7000;
        vm.expectRevert(IMixRegistry.BadSignature.selector);
        mixes.setMixBySig(signer, legs, 0, deadline, sig);
    }

    function test_setMixBySig_erc1271() public {
        Mock1271Wallet wallet = new Mock1271Wallet(signer);
        IMixRegistry.Leg[] memory legs = _legs2(2000, 8000);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(signerKey, _digest(address(wallet), legs, 0, deadline));
        mixes.setMixBySig(address(wallet), legs, 0, deadline, sig);
        (IMixRegistry.Leg[] memory got,) = mixes.mixOf(address(wallet));
        assertEq(got[1].bps, 8000);
    }

    function test_effectiveMix_delistedLegBecomesUsdc_andDefaultsFilled() public {
        _mix3(alice);
        vm.prank(gov);
        allowlist.removeAsset(address(kntq));
        (IMixRegistry.Leg[] memory legs, uint256 mask) = mixes.effectiveMix(alice);
        assertEq(mask, 1 << 2);
        assertEq(legs[2].asset, address(usdc));
        assertEq(legs[2].bps, 2000);
        assertEq(legs[1].maxSlippageBps, 50, "WHYPE default filled in");
        assertEq(legs[0].maxSlippageBps, 0, "USDC default is 0");
    }

    function test_effectiveMix_default() public view {
        (IMixRegistry.Leg[] memory legs, uint256 mask) = mixes.effectiveMix(alice);
        assertEq(mask, 0);
        assertEq(legs.length, 1);
        assertEq(legs[0].asset, address(usdc));
    }

    function test_domain() public {
        MixRegistry other = new MixRegistry(address(allowlist));
        assertTrue(other.DOMAIN_SEPARATOR() != mixes.DOMAIN_SEPARATOR(), "bound to the contract address");
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = mixes.eip712Domain();
        assertEq(name, "Aliquot MixRegistry");
        assertEq(version, "1");
        assertEq(chainId, block.chainid);
        assertEq(verifying, address(mixes));
    }

    /// @dev Regression: an EIP-7702 delegated EOA has code (0xef0100 || delegate). Its own ECDSA signature must
    /// still be accepted even when the delegate has no ERC-1271 (found by the anvil end-to-end test on Elysium state).
    function test_setMixBySig_eip7702DelegatedEoa() public {
        vm.etch(signer, abi.encodePacked(hex"ef0100", address(0xdead)));
        assertGt(signer.code.length, 0);
        IMixRegistry.Leg[] memory legs = _legs2(7000, 3000);
        uint256 deadline = block.timestamp + 1 hours;
        mixes.setMixBySig(signer, legs, 0, deadline, _sign(signerKey, _digest(signer, legs, 0, deadline)));
        (IMixRegistry.Leg[] memory got,) = mixes.mixOf(signer);
        assertEq(got[0].bps, 7000);
        // another key still cannot sign for the delegated EOA
        bytes memory wrong = _sign(0xB0B, _digest(signer, legs, 1, deadline));
        vm.expectRevert(IMixRegistry.BadSignature.selector);
        mixes.setMixBySig(signer, legs, 1, deadline, wrong);
    }

    /// @dev A contract wallet cannot be impersonated by an ECDSA key: only its ERC-1271 answer counts.
    function test_setMixBySig_contractWalletNotSpoofableByEcdsa() public {
        Mock1271Wallet wallet = new Mock1271Wallet(vm.addr(0xC0FFEE));
        IMixRegistry.Leg[] memory legs = _legs2(2000, 8000);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(signerKey, _digest(address(wallet), legs, 0, deadline));
        vm.expectRevert(IMixRegistry.BadSignature.selector);
        mixes.setMixBySig(address(wallet), legs, 0, deadline, sig);
    }
}
