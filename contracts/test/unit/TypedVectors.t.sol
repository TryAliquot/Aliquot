// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {AssetAllowlist} from "../../src/AssetAllowlist.sol";
import {MixRegistry} from "../../src/MixRegistry.sol";
import {TagBinding} from "../../src/TagBinding.sol";
import {NativeTagAdapter} from "../../src/adapters/NativeTagAdapter.sol";
import {IMixRegistry} from "../../src/interfaces/IMixRegistry.sol";
import {ITagAdapter} from "../../src/interfaces/ITagAdapter.sol";
import {ITagRouter} from "../../src/interfaces/ITagRouter.sol";
import {MockNativeRegistry} from "../mocks/Mocks.sol";

/// @notice Cross-language EIP-712 vectors shared with backend/tests/typed.test.ts. The backend computes the digest
/// with viem; here the contracts must accept a signature over that exact digest, proving both hash identically.
contract TypedVectorsTest is Test {
    address constant REG = 0x00000000000000000000000000000000000a11c0;
    address constant BIND = 0x00000000000000000000000000000000000b1d00;
    address constant WALLET = 0x1111111111111111111111111111111111111111;
    address constant USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    address constant WHYPE = 0xbA876237B0F021A6c6D852d6c26E107997cC5E81;
    bytes32 constant SET_MIX_DIGEST = 0x93d1b7dc9edbbe65bdb54e56fbfdb660f43910bed209c4635a1cccc7efb36a7d;
    bytes32 constant BIND_DIGEST = 0xb9cf92b4eb08b777b1d659fa26e037059e874f8aee641b97b3e1ea06e5b0669a;
    uint256 constant KEY = 0xA11C0;
    uint256 constant DEADLINE = 1_800_000_000;

    function setUp() public {
        vm.chainId(99_901);
        vm.warp(1_765_000_000);
        deployCodeTo("Mocks.sol:MockERC20", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        deployCodeTo("Mocks.sol:MockWHYPE", "", WHYPE);
        deployCodeTo("Mocks.sol:Mock1271Wallet", abi.encode(vm.addr(KEY)), WALLET);
    }

    function _sig(bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_setMixVector() public {
        AssetAllowlist allowlist = new AssetAllowlist(address(this), USDC, WHYPE, 2 days);
        deployCodeTo("MixRegistry.sol:MixRegistry", abi.encode(address(allowlist)), REG);
        IMixRegistry.Leg[] memory legs = new IMixRegistry.Leg[](2);
        legs[0] = IMixRegistry.Leg(USDC, 6000, 0, false);
        legs[1] = IMixRegistry.Leg(WHYPE, 4000, 75, true);
        MixRegistry(REG).setMixBySig(WALLET, legs, 0, DEADLINE, _sig(SET_MIX_DIGEST));
        (IMixRegistry.Leg[] memory got,) = MixRegistry(REG).mixOf(WALLET);
        assertEq(got[1].maxSlippageBps, 75);
    }

    function test_bindVector() public {
        MockNativeRegistry names = new MockNativeRegistry();
        bytes32 node = bytes32(uint256(0xabababababababababababababababababababababababababababababababab));
        names.set(uint256(node), WALLET, uint64(block.timestamp + 365 days));
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = keccak256("ely");
        ITagAdapter[] memory ads = new ITagAdapter[](1);
        ads[0] = new NativeTagAdapter(address(names));
        deployCodeTo(
            "TagBinding.sol:TagBinding", abi.encode(address(this), uint64(2 days), ids, ads, new uint64[](1)), BIND
        );
        TagBinding(BIND).bindBySig(ids[0], node, WALLET, 0, DEADLINE, _sig(BIND_DIGEST));
        (address dest,) = TagBinding(BIND).resolveDestination(ids[0], node);
        assertEq(dest, WALLET);
    }

    /// @dev The router's Permit2 witness hashes keccak256(abi.encode(PayParams)); the backend's paramsHash must match.
    function test_payParamsHashVector() public pure {
        ITagRouter.PayParams memory p;
        p.registryId = keccak256("ely");
        p.node = bytes32(uint256(0xabababababababababababababababababababababababababababababababab));
        p.expectedDestination = WALLET;
        p.tokenIn = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
        p.amountIn = 40 ether;
        p.steps = new ITagRouter.SwapStep[](1);
        p.steps[0] = ITagRouter.SwapStep({
            target: 0x6131B5fae19EA4f9D964eAc0408E4408b66337b5,
            data: hex"e21fd0e9deadbeef",
            assetOut: USDC,
            amountIn: 19_900_000_000_000_000_000,
            minOut: 1_300_000_000,
            gasBudget: 900_000
        });
        p.memoHash = bytes32(uint256(0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd));
        p.deadline = 1_800_000_000;
        assertEq(keccak256(abi.encode(p)), 0xd13e2f53db7e49da50f37252a700696e6aadcaf0dcab66be79a53c403b7c039c);
    }
}
